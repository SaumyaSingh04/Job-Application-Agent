"use client";

const PLACES = ["Remote", "India", "Delhi", "Delhi NCR", "Bengaluru", "Mumbai", "Pune", "Hyderabad", "Chennai", "Kolkata", "Noida", "Gurugram", "Ahmedabad", "Jaipur", "Kochi", "Indore",
  "United States", "New York", "San Francisco", "Seattle", "Austin", "Boston", "Canada", "Toronto", "Vancouver", "United Kingdom", "London", "Ireland", "Dublin", "Germany", "Berlin", "Munich",
  "Netherlands", "Amsterdam", "France", "Paris", "Spain", "Barcelona", "Switzerland", "Zurich", "Sweden", "Stockholm", "Poland", "Warsaw", "UAE", "Dubai", "Singapore", "Japan", "Tokyo", "Australia", "Sydney", "Melbourne"];

/** Several places as chips. Any city can be typed; the list only helps. */
export function Places({ value, onChange, label }: { value: string[]; onChange: (places: string[]) => void; label: string }) {
  const add = (input: HTMLInputElement) => {
    const typed = input.value.split(",").map((p) => p.trim()).filter(Boolean);
    if (typed.length) onChange([...value, ...typed.filter((p) => !value.some((v) => v.toLowerCase() === p.toLowerCase()))]);
    input.value = "";
  };
  return (
    <div className="input flex flex-wrap items-center gap-1.5">
      {value.map((place) => <button key={place} type="button" aria-label={`Remove ${place}`} className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs hover:border-axis" onClick={() => onChange(value.filter((p) => p !== place))}>{place} ×</button>)}
      <input list="places" aria-label={label} placeholder={value.length ? "Add another place" : "India, Delhi, London, Remote"} className="min-w-40 flex-1 bg-transparent outline-none placeholder:text-muted/70"
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(e.currentTarget); } }} onBlur={(e) => add(e.currentTarget)}
        onInput={(e) => { if (PLACES.includes(e.currentTarget.value) && (e.nativeEvent as InputEvent).inputType !== "insertText") add(e.currentTarget); }} />
      <datalist id="places">{PLACES.map((p) => <option key={p} value={p} />)}</datalist>
    </div>
  );
}
