import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const COLORS = ['#c6ff3d', '#f4efe6', '#7aa62a', '#a9a499', '#ffc857', '#ff8a7e'];
const axis = { stroke: '#a9a499', fontSize: 11 };
const tip = { contentStyle: { background: '#1a1b18', border: '1px solid #2c2e29', color: '#f4efe6' }, labelStyle: { color: '#c6ff3d' } };

// data: [{date, value, ...}]; keys: [{k, name}]
export function Chart({ data, type = 'line', keys = [{ k: 'value', name: 'Value' }], x = 'date', height = 230, empty = 'No data in this period yet.' }) {
  if (!data?.length) return <div className="mut empty" style={{ minHeight: height / 2 }}>{empty}</div>;
  const C = type === 'bar' ? BarChart : LineChart;
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <C data={data} margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
          <CartesianGrid stroke="#2c2e29" vertical={false} />
          <XAxis dataKey={x} {...axis} tickFormatter={(v) => String(v).slice(5)} /><YAxis {...axis} allowDecimals />
          <Tooltip {...tip} />{keys.length > 1 && <Legend />}
          {keys.map((s, i) => type === 'bar'
            ? <Bar key={s.k} dataKey={s.k} name={s.name} fill={COLORS[i]} />
            : <Line key={s.k} type="monotone" dataKey={s.k} name={s.name} stroke={COLORS[i]} strokeWidth={2} dot={{ r: 2 }} connectNulls />)}
        </C>
      </ResponsiveContainer>
    </div>
  );
}
export function Pie2({ data, height = 230, empty = 'No data yet.' }) {
  if (!data?.length) return <div className="mut empty" style={{ minHeight: height / 2 }}>{empty}</div>;
  return (
    <div style={{ width: '100%', height }}><ResponsiveContainer><PieChart>
      <Pie data={data} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} stroke="#111210">{data.map((d, i) => <Cell key={d.name} fill={COLORS[i % COLORS.length]} />)}</Pie>
      <Tooltip {...tip} /><Legend /></PieChart></ResponsiveContainer></div>
  );
}
