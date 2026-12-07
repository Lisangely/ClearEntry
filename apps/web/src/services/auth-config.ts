import { apiRequest } from "@/services/api";

export interface AuthConfig {
  authRequired: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
}

export function getAuthConfig() {
  return apiRequest<AuthConfig>("/api/auth/config");
}
