// One set of outline icons for the signed-in workspace.
const paths = {
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6",
  camera: "M8 6l2-3h4l2 3h4q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1z",
  work: "M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6a1 1 0 0 1 1 1v3H8V4a1 1 0 0 1 1-1ZM8 12h8M8 16h6",
  calendar:
    "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 10h18M8 14h.1m3.9 0h.1m3.9 0h.1M8 17.5h.1m3.9 0h.1",
  upkeep: "M14.2 6.8 18 3a6 6 0 0 0-7.6 7.6L3.5 17.5a2.1 2.1 0 0 0 3 3l6.9-6.9A6 6 0 0 0 21 6l-3.8 3.8z",
  buildings: "M2 21h20M4 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17m0-13h4a1 1 0 0 1 1 1v12M8 7h3m-3 4h3m-3 4h3m-1.5 6v-2",
  equipment: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  inventory: "M3 4h18a1 1 0 0 1 1 1v4H2V5a1 1 0 0 1 1-1ZM4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9M9.5 13h5",
  vendors:
    "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v2",
  expenses: "M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6m-6 4h6m-6 4h2",
  more: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  inbox: "M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5",
  down: "m6 9 6 6 6-6",
  close: "m6 6 12 12M6 18 18 6",
  edit: "M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1 1-5ZM14 6l4 4",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7",
  plus: "M5 12h14M12 5v14",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5",
  chat: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5",
  flag: "M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 0 3 3 5-6",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1",
  board: "M3 4h4v16H3zM10 4h4v10h-4zM17 4h4v13h-4z",
  settings: "M4 7h7m6 0h3M4 17h3m6 0h7M17 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM13 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  hvac: "M12 2v20M9 4l3 3 3-3M9 20l3-3 3 3M3.34 7l17.32 10M3.34 17 20.66 7M4 10.5 8 9.7 7 6m10 12-1-3.7 4-.8M4 13.5l4 .8L7 18m10-12-1 3.7 4 .8",
  water: "M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM9 14q0 3 3 3",
  power: "m14 2-11 12h8l-1 8 11-13h-8z",
  safety: "m12 3 8 3v6q0 6-8 10-8-4-8-10V6zM9 12l2 2 4-4",
  grounds: "M4 21 16 9M6 19C0 8 10 5 21 3c0 13-4 19-15 16Z",
};

export type IconName = keyof typeof paths;

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} shrink-0`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
