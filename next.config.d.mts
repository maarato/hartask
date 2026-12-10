/** Types for next.config.mjs, so the tests can check the headers it sends. */
import type { NextConfig } from 'next';
export declare function securityHeaders(phase: string): { key: string; value: string }[];
declare function nextConfig(phase: string): NextConfig;
export default nextConfig;
