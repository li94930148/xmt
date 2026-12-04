export interface Permission {
  id: number;
  code: string;
  name: string;
  module: string;
}

export interface Role {
  id: number;
  code: string;
  name: string;
  description: string;
  is_system: boolean;
  user_count: number;
  permission_count: number;
  permissions: Permission[];
}
