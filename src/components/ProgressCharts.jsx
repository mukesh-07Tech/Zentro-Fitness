import { Chart } from './Charts.jsx';
import { Async, Kpi, Panel, useAsync } from './ui.jsx';
import { loadProgress } from '../lib/progress';

export default function ProgressCharts({ clientId, range }) {
  const st = useAsync(() => loadProgress(clientId, range.from, range.to), [clientId, range.from, range.to]);
  return (
    <Async state={st}>{(d) => (
      <div className="pg">
        <div className="kpis">
          <Kpi label="Attendance" value={d.summary.attendancePct + '%'} sub={`${d.summary.attendedDays} of ${d.summary.days} days`} />
          <Kpi label="Weight change" value={d.summary.firstWeight != null ? `${(d.summary.lastWeight - d.summary.firstWeight).toFixed(1)} kg` : '—'} sub={d.summary.lastWeight != null ? `now ${d.summary.lastWeight} kg` : 'no entries'} />
          <Kpi label="Avg steps" value={d.summary.avgSteps?.toLocaleString('en-IN')} /><Kpi label="Avg sleep" value={d.summary.avgSleep != null ? d.summary.avgSleep + ' h' : null} />
          <Kpi label="Exercises done" value={d.summary.exercisesDone} /><Kpi label="Missed check-outs" value={d.summary.missedCheckouts} />
        </div>
        <div className="g2">
          <Panel title="Weight (kg)"><Chart data={d.weight} keys={[{ k: 'weight', name: 'Weight' }]} /></Panel>
          <Panel title="BMI"><Chart data={d.bmi} keys={[{ k: 'bmi', name: 'BMI' }]} empty="Add height with a weight entry to see BMI." /></Panel>
          <Panel title="Calories: assigned vs consumed"><Chart type="bar" data={d.nutrition} keys={[{ k: 'kcal_assigned', name: 'Assigned' }, { k: 'kcal_consumed', name: 'Consumed' }]} empty="No completed meals yet." /></Panel>
          <Panel title="Protein (g): assigned vs consumed"><Chart type="bar" data={d.nutrition} keys={[{ k: 'protein_assigned', name: 'Assigned' }, { k: 'protein_consumed', name: 'Consumed' }]} empty="No completed meals yet." /></Panel>
          <Panel title="Water (ml): target vs consumed"><Chart type="bar" data={d.water} keys={[{ k: 'target', name: 'Target' }, { k: 'consumed', name: 'Consumed' }]} /></Panel>
          <Panel title="Sleep (hours)"><Chart data={d.sleep} keys={[{ k: 'hours', name: 'Sleep' }]} /></Panel>
          <Panel title="Steps"><Chart type="bar" data={d.steps} keys={[{ k: 'steps', name: 'Steps' }]} /></Panel>
          <Panel title="Attendance (sessions)"><Chart type="bar" data={d.attendance} keys={[{ k: 'sessions', name: 'Sessions' }]} /></Panel>
          <Panel title="Workout exercises completed"><Chart type="bar" data={d.workouts} keys={[{ k: 'exercises', name: 'Completed' }]} /></Panel>
          <Panel title="Body measurements (cm)"><Chart data={d.measures} keys={[{ k: 'waist', name: 'Waist' }, { k: 'chest', name: 'Chest' }, { k: 'arms', name: 'Arms' }, { k: 'thighs', name: 'Thighs' }]} /></Panel>
        </div>
      </div>)}</Async>
  );
}
