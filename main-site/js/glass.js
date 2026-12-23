// What is liquid glass here: the top bar, the chat and the dialogs, which
// float over the page. The game card and race panels are content, so they stay plain.

import { startGlass } from "./glass-page.js";

startGlass({
  lens: [".topbar", ".chat-btn", ".chat-panel", ".modal"],
});
