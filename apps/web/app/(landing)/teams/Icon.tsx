const paths = {
  arrow: "M5 12h14m-6-6 6 6-6 6",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm7 4v3",
  copy: "M9 8h10q2 0 2 2v10q0 2-2 2H9q-2 0-2-2V10q0-2 2-2Zm7-4q0-2-2-2H5Q3 2 3 4v11q0 2 1 2",
  check: "m4 12 5 5L20 6",
  download: "M12 2v13m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4",
  recap: "M4 5h13v16H4zM8 2h12v15M8 16v-3m4 3V9",
  close: "m6 6 12 12M6 18 18 6",
  fire: "M12 22a8 8 0 0 1-8-8c0-3 1-5 3-7 0 3 1.5 4 2.5 4 2-3 3-5 2-10C16 4 20 9 20 14a8 8 0 0 1-8 8Z",
  flag: "M5 22V3m0 1c5-4 9 4 15 0v10c-6 4-10-4-15 0",
  plus: "M12 4v16M4 12h16",
};

export function Icon({ name, className = "size-4" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill={name === "fire" ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={paths[name]} />
    </svg>
  );
}
