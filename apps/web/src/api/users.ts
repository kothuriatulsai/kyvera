import type {
  ChangeUserRoleRequest,
  CreateUserRequest,
  DeactivateUserRequest,
  ProjectMembership,
  TemporaryPasswordResponse,
  UserSummary,
} from '@kyvera/shared-types'
import { apiDelete, apiGet, apiPatch, apiPost } from './client'

const enc = encodeURIComponent

export const fetchUsers = () => apiGet<UserSummary[]>('/users')

export const createUser = (body: CreateUserRequest) => apiPost<TemporaryPasswordResponse>('/users', body)

export const changeUserRole = (id: string, body: ChangeUserRoleRequest) =>
  apiPatch<UserSummary>(`/users/${enc(id)}/role`, body)

// ADR 0019 (N8): `force: true` re-submits after the admin has confirmed the
// "Deactivate anyway" dialog's consequence list.
export const deactivateUser = (id: string, body: DeactivateUserRequest = {}) =>
  apiPost<UserSummary>(`/users/${enc(id)}/deactivate`, body)

export const reactivateUser = (id: string) => apiPost<UserSummary>(`/users/${enc(id)}/reactivate`)

export const resetPassword = (id: string) => apiPost<TemporaryPasswordResponse>(`/users/${enc(id)}/reset-password`)

export const fetchProjectsForUser = (id: string) => apiGet<ProjectMembership[]>(`/users/${enc(id)}/projects`)

export const deleteUser = (id: string) => apiDelete(`/users/${enc(id)}`)
