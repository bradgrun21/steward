// The node test runner isolates each file. Exercise the resumed workflows in
// their original suites while the pause tests run with the application defaults.
Object.assign(process.env, { NODE_ENV: "test", STEWARD_TEST_EVENTS: "enabled" });
