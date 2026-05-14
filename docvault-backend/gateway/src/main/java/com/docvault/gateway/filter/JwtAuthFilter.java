package com.docvault.gateway.filter;

import com.docvault.gateway.repository.UserRepository;
import com.docvault.gateway.service.AuthService;
import com.docvault.shared.jwt.JwtUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cloud.gateway.filter.GatewayFilter;
import org.springframework.cloud.gateway.filter.factory.AbstractGatewayFilterFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

@Component("JwtAuthFilter")
@Slf4j
public class JwtAuthFilter extends AbstractGatewayFilterFactory<JwtAuthFilter.Config> {

    private final JwtUtil        jwtUtil;
    private final AuthService    authService;
    private final UserRepository userRepository;

    public JwtAuthFilter(JwtUtil jwtUtil, AuthService authService,
                         UserRepository userRepository) {
        super(Config.class);
        this.jwtUtil        = jwtUtil;
        this.authService    = authService;
        this.userRepository = userRepository;
    }

    @Override
    public GatewayFilter apply(Config config) {
        return (exchange, chain) -> {
            String authHeader = exchange.getRequest().getHeaders()
                    .getFirst(HttpHeaders.AUTHORIZATION);

            if (authHeader == null || !authHeader.startsWith("Bearer "))
                return unauthorized(exchange, "Missing Authorization header");

            String token = authHeader.substring(7);

            if (!jwtUtil.isValid(token))
                return unauthorized(exchange, "Invalid or expired token");

            if (authService.isTokenBlacklisted(token))
                return unauthorized(exchange, "Token revoked");

            String userId = jwtUtil.extractUserId(token);
            String email  = jwtUtil.extractEmail(token);
            String role   = jwtUtil.extractRole(token);

            // C3 Part 2: look up the user's departmentId and inject it as a header
            // so downstream services can apply department-based authorization
            String departmentId = userRepository.findById(userId)
                    .map(u -> u.getDepartmentId() != null ? u.getDepartmentId() : "")
                    .orElse("");

            ServerWebExchange mutated = exchange.mutate()
                    .request(r -> r.headers(h -> {
                        h.set("X-User-Id",            userId);
                        h.set("X-User-Email",         email);
                        h.set("X-User-Role",          role);
                        h.set("X-User-Department-Id", departmentId);
                    })).build();

            log.debug("JWT valid userId={} role={} deptId={}", userId, role, departmentId);
            return chain.filter(mutated);
        };
    }

    private Mono<Void> unauthorized(ServerWebExchange exchange, String message) {
        log.warn("Unauthorized: {}", message);
        exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
        exchange.getResponse().getHeaders().add("Content-Type", "application/json");
        byte[] body = ("{\"success\":false,\"message\":\"" + message + "\"}").getBytes();
        return exchange.getResponse()
                .writeWith(Mono.just(exchange.getResponse()
                        .bufferFactory().wrap(body)));
    }

    public static class Config {}
}
