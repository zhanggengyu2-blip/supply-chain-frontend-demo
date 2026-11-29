import fs from 'node:fs'
import {PLATFORM_PROFILES} from '../src/config/platforms.ts'
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
for(const [key,p] of Object.entries(PLATFORM_PROFILES)){
 const cards=p.steps.map((step,i)=>{const lines=step.match(/.{1,32}/gu)||[];const y=160+i*155;return `<rect x="54" y="${y}" width="1072" height="132" rx="10" fill="#fff" stroke="#dbe3ec"/><circle cx="95" cy="${y+43}" r="22" fill="#e9f1fc"/><text x="95" y="${y+51}" text-anchor="middle" font-size="22" fill="#356baf">${i+1}</text>${lines.map((line,n)=>`<text x="140" y="${y+45+n*29}" font-size="23" fill="#25394f">${esc(line)}</text>`).join('')}`}).join('')
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1180" height="930" viewBox="0 0 1180 930"><rect width="1180" height="930" fill="#f4f6fa"/><g font-family="PingFang SC,Microsoft YaHei,sans-serif"><text x="54" y="66" font-size="32" font-weight="bold" fill="#23364b">${esc(p.name)} · 商家店铺授权指引</text><text x="54" y="111" font-size="21" fill="#63758a">${esc(p.authMode)}</text>${cards}<text x="54" y="820" font-size="20" fill="#5c6b7d">商家只需核对店铺与授权范围，无需申请服务商App Key或提交密码。</text><text x="54" y="860" font-size="18" fill="#8a6470">教学操作示意，非官方平台截图；实际菜单、订购条件及权限以平台当前页面为准。</text><text x="54" y="897" font-size="17" fill="#75879a">资料核对：2026-11-21 ${p.verified?'· 官方资料链接见教程窗口':'· 具体商家菜单尚未核实，请查阅官方授权说明'}</text></g></svg>`
 fs.writeFileSync(`public/tutorials/${key}.svg`,svg)
}
