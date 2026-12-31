package com.portal.movies.auth;

import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Encoders;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class JwtServiceTest {
    private final String secret = Encoders.BASE64.encode(Jwts.SIG.HS256.key().build().getEncoded());

    @Test void signedTokenResolvesOnlyWithItsOwnKey() {
        var service = new JwtService(secret, 5);
        String token = service.issue(42L);
        assertEquals(42L, service.parseUserId(token));
        var other = new JwtService(Encoders.BASE64.encode(Jwts.SIG.HS256.key().build().getEncoded()), 5);
        assertThrows(JwtException.class, () -> other.parseUserId(token));
    }

    @Test void rejectsMalformedAndShortKeys() {
        assertThrows(IllegalArgumentException.class, () -> new JwtService("!" + secret, 5));
        assertThrows(io.jsonwebtoken.security.WeakKeyException.class, () -> new JwtService("YQ==", 5));
    }

    @Test void rejectsUnsignedEncryptedAndMalformedTokensBeforeParsing() {
        var service = new JwtService(secret, 5);
        String unsigned = Jwts.builder().subject("42").compact();
        String encrypted = Jwts.builder().subject("42")
                .encryptWith(Jwts.ENC.A256GCM.key().build(), Jwts.ENC.A256GCM).compact();
        for (String token : java.util.List.of(unsigned, encrypted, "", "a.b", "a..b", "a.b.c.d")) {
            assertThrows(IllegalArgumentException.class, () -> service.parseUserId(token));
        }
    }

    @Test void enforcesMinimumKeySize() {
        assertThrows(io.jsonwebtoken.security.WeakKeyException.class, () -> new JwtService("", 5));
        assertThrows(io.jsonwebtoken.security.WeakKeyException.class,
                () -> new JwtService(Encoders.BASE64.encode(new byte[31]), 5));
        assertDoesNotThrow(() -> new JwtService(secret, 5));
    }

    @Test void requiresAnExpirationOnSignedTokens() {
        var key = Jwts.SIG.HS256.key().build();
        var service = new JwtService(Encoders.BASE64.encode(key.getEncoded()), 5);
        var token = Jwts.builder().subject("42").signWith(key).compact();
        assertThrows(IllegalArgumentException.class, () -> service.parseUserId(token));
    }

    @Test void expirationIsEnforced() {
        var expired = new JwtService(secret, -1);
        assertThrows(ExpiredJwtException.class, () -> expired.parseUserId(expired.issue(42L)));
    }
}
