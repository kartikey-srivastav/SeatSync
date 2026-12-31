package com.portal.movies.auth;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import javax.crypto.SecretKey;
import java.time.Instant;
import java.util.Date;

@Service
public class JwtService {
    private final SecretKey key;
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
        this.key = Keys.hmacShaKeyFor(decoded);
        this.expirationMinutes = expirationMinutes;
    }

    public String issue(Long userId) {
        Instant now = Instant.now();
        return Jwts.builder().subject(userId.toString())
                .issuedAt(Date.from(now)).expiration(Date.from(now.plusSeconds(expirationMinutes * 60)))
                .signWith(key).compact();
    }

    public Long parseUserId(String token) {
        // A compact signed JWT has three parts. Reject five-part JWE before invoking JJWT.
        int first = token.indexOf('.');
        int second = token.indexOf('.', first + 1);
        if (first <= 0 || second <= first + 1 || second == token.length() - 1 || token.lastIndexOf('.') != second) {
            throw new IllegalArgumentException("Expected a compact signed token");
        }
        Claims claims = Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload();
        if (claims.getExpiration() == null) throw new IllegalArgumentException("Missing expiration");
        return Long.valueOf(claims.getSubject());
    }
}
