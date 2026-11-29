export interface UserVO { id: number; nickname: string; username?: string }
export const getSimpleUserList = async (): Promise<UserVO[]> => [
  { id: 1, nickname: '供应链管理员', username: 'admin' },
  { id: 2, nickname: '采购专员', username: 'buyer' }
]
