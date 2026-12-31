package com.portal.movies.auth;

import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.DirectEncrypter;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.security.oauth2.jwt.JwtException;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;

import static org.junit.jupiter.api.Assertions.*;

class JwtServiceTest {
    private static String randomSecret(int length) {
        byte[] bytes = new byte[length];
        new SecureRandom().nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    private final String secret = randomSecret(32);

    private String signed(String key, JWSAlgorithm algorithm, JWTClaimsSet claims) throws JOSEException {
        var jwt = new SignedJWT(new JWSHeader(algorithm), claims);
        jwt.sign(new MACSigner(Base64.getDecoder().decode(key)));
        return jwt.serialize();
    }

    @Test void signedTokenResolvesOnlyWithItsOwnKey() {
        var service = new JwtService(secret, 5);
        String token = service.issue(42L);
        assertEquals(42L, service.parseUserId(token));
        var other = new JwtService(randomSecret(32), 5);
        assertThrows(JwtException.class, () -> other.parseUserId(token));
    }

    @Test void rejectsMalformedAndShortKeys() {
        assertThrows(IllegalArgumentException.class, () -> new JwtService("!" + secret, 5));
        assertThrows(IllegalArgumentException.class, () -> new JwtService("YQ==", 5));
    }

    @Test void rejectsUnsignedEncryptedAndMalformedTokensBeforeParsing() throws Exception {
        var service = new JwtService(secret, 5);
        var encrypted = new JWEObject(new JWEHeader(JWEAlgorithm.DIR, EncryptionMethod.A256GCM),
                new Payload("{\"sub\":\"42\"}"));
        encrypted.encrypt(new DirectEncrypter(Base64.getDecoder().decode(secret)));
        String unsigned = new com.nimbusds.jwt.PlainJWT(new JWTClaimsSet.Builder().subject("42").build()).serialize();
        for (String token : java.util.List.of(unsigned, encrypted.serialize(), "", "a.b", "a..b", "a.b.c.d",
                service.issue(42L) + "!")) {
            assertThrows(IllegalArgumentException.class, () -> service.parseUserId(token));
        }
        assertThrows(JwtException.class, () -> service.parseUserId("a.b.c"));
    }

    @Test void enforcesMinimumKeySize() {
        assertThrows(IllegalArgumentException.class, () -> new JwtService("", 5));
        assertThrows(IllegalArgumentException.class, () -> new JwtService(randomSecret(31), 5));
        assertDoesNotThrow(() -> new JwtService(secret, 5));
    }

    @Test void requiresAnExpirationOnSignedTokens() throws Exception {
        var service = new JwtService(secret, 5);
        var token = signed(secret, JWSAlgorithm.HS256, new JWTClaimsSet.Builder().subject("42").build());
        assertThrows(IllegalArgumentException.class, () -> service.parseUserId(token));
    }

    @Test void expirationIsEnforced() {
        var service = new JwtService(secret, 5);
        String token = new JwtService(secret, -1).issue(42L);
        assertThrows(JwtException.class, () -> service.parseUserId(token));
    }

    @ParameterizedTest
    @CsvSource({"32,HS256", "47,HS256", "48,HS384", "63,HS384", "64,HS512", "80,HS512"})
    void preservesIssuerAlgorithmAndLifetime(int length, String expected) throws Exception {
        String key = randomSecret(length);
        var service = new JwtService(key, 120);
        String token = service.issue(42L);
        var parsed = SignedJWT.parse(token);
        assertEquals(expected, parsed.getHeader().getAlgorithm().getName());
        var claims = parsed.getJWTClaimsSet();
        assertEquals("42", claims.getSubject());
        assertEquals(7200000L, claims.getExpirationTime().getTime() - claims.getIssueTime().getTime());
        assertEquals(42L, new JwtService(key, 120).parseUserId(token));
    }

    @Test void rejectsAlgorithmDowngradeAndInvalidSubject() throws Exception {
        String key = randomSecret(64);
        var service = new JwtService(key, 5);
        var claims = new JWTClaimsSet.Builder().expirationTime(Date.from(Instant.now().plusSeconds(60)));
        String downgraded = signed(key, JWSAlgorithm.HS256, claims.subject("42").build());
        assertThrows(JwtException.class, () -> service.parseUserId(downgraded));
        String invalid = signed(key, JWSAlgorithm.HS512, claims.subject("abc").build());
        assertThrows(IllegalArgumentException.class, () -> service.parseUserId(invalid));
    }
}
