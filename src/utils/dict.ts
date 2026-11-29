import dictionaries from '../mock/dictionaries.json'
export interface DictDataType { label: string; value: string; colorType?: string; cssClass?: string }
export const DICT_TYPE = new Proxy({} as Record<string, string>, { get: (_, key) => String(key).toLowerCase() })
export const getDictOptions = (type: string): DictDataType[] => (dictionaries as any)[type] || []
export const getIntDictOptions = (type: string) => getDictOptions(type).map(x => ({ ...x, value: Number(x.value) }))
export const getStrDictOptions = getDictOptions
export const getDictLabel = (type: string, value: unknown) => getDictOptions(type).find(x => x.value === String(value))?.label || String(value ?? '')
