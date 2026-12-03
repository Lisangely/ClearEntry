import type {
  Company,
  CompanyDetails,
  CompanyListResponse,
  CompanyResponse,
  CompanyStatus,
  CreateCompanyInput,
  UpdateCompanyInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export interface ListCompaniesParams {
  search?: string;
  status?: CompanyStatus | "all";
}

export async function listCompanies(
  params: ListCompaniesParams = {},
): Promise<Company[]> {
  const query = new URLSearchParams();
  if (params.search?.trim()) {
    query.set("search", params.search.trim());
  }
  if (params.status && params.status !== "all") {
    query.set("status", params.status);
  }

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await apiRequest<CompanyListResponse>(
    `/api/companies${suffix}`,
  );
  return response.data;
}

export async function getCompany(id: string): Promise<CompanyDetails> {
  const response = await apiRequest<CompanyResponse>(`/api/companies/${id}`);
  return response.data;
}

export async function createCompany(
  input: CreateCompanyInput,
): Promise<CompanyDetails> {
  const response = await apiRequest<CompanyResponse>("/api/companies", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function updateCompany(
  id: string,
  input: UpdateCompanyInput,
): Promise<CompanyDetails> {
  const response = await apiRequest<CompanyResponse>(`/api/companies/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return response.data;
}
