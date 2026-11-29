// 本地模拟导出，实际文件为 UTF-8 CSV，不冒充后端生成的 Excel。
export default { excel(data: Blob, name: string) {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a'); a.href = url; a.download = name.replace(/\.xlsx?$/, '.csv')
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
} }
