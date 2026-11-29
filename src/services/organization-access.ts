import { shallowRef } from 'vue'
import { dispatch, snapshot } from '../mock/engine'
import { canOpenPage, organizationState } from '../mock/organization'
import type { Row } from '../mock/seed'

export const organization = shallowRef(organizationState(snapshot()))
export const canAccess = (path: string) => canOpenPage(organization.value, path)

export async function updateOrganization(action: string, data: Row) {
  const result = await dispatch({ url: '/organization/' + action, data })
  organization.value = organizationState(snapshot())
  return result
}
