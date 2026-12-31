package com.portal.movies.auth;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import java.time.Duration;
import java.util.regex.Pattern;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import javax.crypto.SecretKey;
import java.time.Instant;
import java.util.Date;

@Service
public class JwtService {
    private static final Pattern COMPACT = Pattern.compile("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+");
    private final SecretKey key;
    private final MacAlgorithm algorithm;
    private final NimbusJwtDecoder decoder;
    private final long expirationMinutes;

    public JwtService(@Value("${app.jwt.secret}") String base64Secret,
                      @Value("${app.jwt.expiration-minutes:120}") long expirationMinutes) {
        byte[] decoded = Base64.getDecoder().decode(base64Secret);
        try {
            String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(decoded));
            if (fingerprint.equals("d46f4becca8f7daa39542fd9967b4cf12bfdf38f84f3c2dd5bb91a7528f4a7a4")) {
                throw new IllegalArgumentException("Replace the retired demo JWT_SECRET before starting SeatSync");
            }
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
        if (decoded.length < 32) throw new IllegalArgumentException("JWT_SECRET requires at least 32 random bytes");
        // Match the previous issuer's choice for each configured key, never the incoming header.
        algorithm = decoded.length >= 64 ? MacAlgorithm.HS512 :
                decoded.length >= 48 ? MacAlgorithm.HS384 : MacAlgorithm.HS256;
        key = new SecretKeySpec(decoded, "HmacSHA" + algorithm.getName().substring(2));
        decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(algorithm).build();
        decoder.setJwtValidator(new JwtTimestampValidator(Duration.ZERO));
        this.expirationMinutes = expirationMinutes;
    }

    public String issue(Long userId) {
        Instant now = Instant.now();
        var claims = new JWTClaimsSet.Builder().subject(userId.toString())
                .issueTime(Date.from(now)).expirationTime(Date.from(now.plusSeconds(expirationMinutes * 60)))
                .build();
        var token = new SignedJWT(new JWSHeader(JWSAlgorithm.parse(algorithm.getName())), claims);
        try {
            token.sign(new MACSigner(key));
            return token.serialize();
        } catch (JOSEException ex) {
            throw new IllegalStateException("JWT signing failed", ex);
        }
    }

    public Long parseUserId(String token) {
        if (token == null || !COMPACT.matcher(token).matches()) {
            throw new IllegalArgumentException("Expected a compact signed token");
        }
        var jwt = decoder.decode(token);
        if (jwt.getExpiresAt() == null || !Instant.now().isBefore(jwt.getExpiresAt())) {
            throw new IllegalArgumentException("Missing or expired deadline");
        }
        return Long.valueOf(jwt.getSubject());
    }
}
