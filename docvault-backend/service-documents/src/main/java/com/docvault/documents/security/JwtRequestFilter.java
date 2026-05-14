package com.docvault.documents.security;

import com.docvault.shared.jwt.JwtUtil;
import io.jsonwebtoken.Claims;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;

/**
 * C3 Part 1 - Documents service validates JWT itself.
 * Owner_id is ALWAYS taken from the JWT, never from the request body.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class JwtRequestFilter extends OncePerRequestFilter {

    private final JwtUtil jwtUtil;

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain)
            throws ServletException, IOException {

        String path = request.getRequestURI();
        if (path.startsWith("/actuator")) {
            chain.doFilter(request, response);
            return;
        }

        // Trust Gateway-injected headers (already validated upstream)
        String userId = request.getHeader("X-User-Id");
        if (userId != null && !userId.isBlank()) {
            chain.doFilter(request, response);
            return;
        }

        // Direct call: validate JWT ourselves
        String authHeader = request.getHeader("Authorization");
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            sendUnauthorized(response, "Missing Authorization header");
            return;
        }

        String token = authHeader.substring(7);
        if (!jwtUtil.isValid(token)) {
            sendUnauthorized(response, "Invalid or expired JWT");
            return;
        }

        Claims claims = jwtUtil.validateAndParse(token);

        // Wrap request to inject user identity headers so controllers read them uniformly
        HttpServletRequestWrapper wrapped = new HttpServletRequestWrapper(request) {
            @Override
            public String getHeader(String name) {
                return switch (name) {
                    case "X-User-Id"    -> claims.getSubject();
                    case "X-User-Email" -> claims.get("email", String.class);
                    case "X-User-Role"  -> claims.get("role",  String.class);
                    default             -> super.getHeader(name);
                };
            }
        };

        log.debug("JWT filter docs – userId={}", claims.getSubject());
        chain.doFilter(wrapped, response);
    }

    private void sendUnauthorized(HttpServletResponse response, String msg) throws IOException {
        response.setStatus(401);
        response.setContentType("application/json");
        response.getWriter().write("{\"success\":false,\"message\":\"" + msg + "\"}");
    }
}
