import type { User } from '../../types';

export interface RoleOption {
  id: number;
  code: string;
  name: string;
}

export interface UserFormData {
  username: string;
  password: string;
  email: string;
  role: string;
  name: string;
  enabled: boolean;
}

export type UserEditPatchFields = Omit<Partial<Pick<User, 'email' | 'role' | 'name' | 'enabled'>>, 'role'> & { role?: string };
export type UserEditRequestPatch = UserEditPatchFields & { password?: string };

export function buildUserEditPatch(user: User, formData: UserFormData): UserEditRequestPatch {
  const patch: UserEditRequestPatch = {};
  if (formData.email !== (user.email || '')) patch.email = formData.email;
  if (formData.role !== user.role) patch.role = formData.role;
  if (formData.name !== (user.name || '')) patch.name = formData.name;
  if (formData.enabled !== user.enabled) patch.enabled = formData.enabled;
  if (formData.password) patch.password = formData.password;
  return patch;
}

export function buildLegacyUserEditPatch(formData: UserFormData): UserEditRequestPatch {
  return {
    email: formData.email,
    role: formData.role,
    name: formData.name,
    enabled: formData.enabled,
    ...(formData.password ? { password: formData.password } : {}),
  };
}

export const USER_PAGE_SIZE = 50;

export function buildDefaultForm(roleCode = 'member'): UserFormData {
  return {
    username: '',
    password: '',
    email: '',
    role: roleCode,
    name: '',
    enabled: true,
  };
}
