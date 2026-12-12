import { offset, today } from "../domain";
export interface DatesValue {
  startDate: string;
  endDate: string;
}
export function initialDates() {
  const startDate = today();
  return { startDate, endDate: startDate };
}
export function Dates({
  value,
  onChange,
  week = false,
}: {
  value: DatesValue;
  onChange: (dates: DatesValue) => void;
  week?: boolean;
}) {
  const { startDate, endDate } = value;
  return (
    <div className="te-dates">
      <label>
        Start date
        <input
          type="date"
          required
          min={today()}
          value={startDate}
          onChange={(e) => {
            const start = e.target.value;
            const reset =
              start &&
              (start > endDate || (week && offset(start, 6) < endDate));
            onChange({ startDate: start, endDate: reset ? start : endDate });
          }}
        />
      </label>
      <label>
        End date
        <input
          type="date"
          required
          min={startDate || today()}
          max={week && startDate ? offset(startDate, 6) : undefined}
          value={endDate}
          onChange={(e) => onChange({ ...value, endDate: e.target.value })}
        />
      </label>
    </div>
  );
}
