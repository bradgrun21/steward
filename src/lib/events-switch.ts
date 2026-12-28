// One source switch for Events, the calendar-fed cleaning lists and Asana.
// Pausing leaves existing data, connections and schedules in place.
const paused = true;
export const eventsEnabled = !paused || (process.env.NODE_ENV === "test" && process.env.STEWARD_TEST_EVENTS === "enabled");
export const eventsPausedMessage = "Events and Asana are paused.";
