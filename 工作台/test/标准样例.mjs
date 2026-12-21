import {db,Papa,studio as st} from '../node.mjs';
export const one=(id)=>{
  const s=st.catalog[id];
  const special={结果:'通过',审核状态:'已审',开播时间:'2026-09-01 22:00',下播时间:'2026-09-02 01:05',结束时间:'2026-09-02 01:00',开始时间:'2026-09-01 23:00',生效日:'2026-09-01',失效日:'2026-11-01',统计口径:s.basis||'支付',账号代号:'A',店铺:'A',授权状态:'已授权'};
  const value=k=>special[k]||({'日期':'2026-09-01','日期时间':'2026-09-01 11:00:00','日期或日期时间':'2026-09-01','非负数':'1','数值':'1','十进制金额':'21.00'}[db.fields[k].type]||'ABC1');
  const keys=s.basis?s.fields.filter(k=>k!=='统计口径'):s.fields;
  return Papa.unparse([keys,keys.map(value)]);
};
