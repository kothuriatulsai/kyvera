import type {
  AddProjectMemberRequest,
  CancelProjectRequest,
  CreateProjectRequest,
  Project,
  ProjectMember,
  ReopenProjectRequest,
  UserSummary,
} from '@kyvera/shared-types'
import { apiDelete, apiGet, apiPost } from './client'

const enc = encodeURIComponent

export const fetchProjects = () => apiGet<Project[]>('/projects')

export const fetchProject = (id: string) => apiGet<Project>(`/projects/${enc(id)}`)

export const createProject = (body: CreateProjectRequest) => apiPost<Project>('/projects', body)

export const fetchProjectMembers = (projectId: string) =>
  apiGet<ProjectMember[]>(`/projects/${enc(projectId)}/members`)

/** PMO/ADMIN only - active users not already a member, and not a see-all
 * role (ADMIN/PMO/MANAGEMENT already see every Project, so they're not
 * eligible to be added either - the server filters this, not the UI). */
export const fetchMembershipCandidates = (projectId: string) =>
  apiGet<UserSummary[]>(`/projects/${enc(projectId)}/members/candidates`)

export const addProjectMember = (projectId: string, body: AddProjectMemberRequest) =>
  apiPost<ProjectMember>(`/projects/${enc(projectId)}/members`, body)

export const removeProjectMember = (projectId: string, userId: string) =>
  apiPost<void>(`/projects/${enc(projectId)}/members/${enc(userId)}/remove`)

export const cancelProject = (id: string, body: CancelProjectRequest) =>
  apiPost<Project>(`/projects/${enc(id)}/cancel`, body)

export const reopenProject = (id: string, body: ReopenProjectRequest) =>
  apiPost<Project>(`/projects/${enc(id)}/reopen`, body)

export const deleteProject = (id: string) => apiDelete(`/projects/${enc(id)}`)
