/**
 * Resource barrel — imports each resource module for its side-effect
 * `registerResource(...)` call.
 */
import './agents.js';
import './messaging-groups.js';
import './wirings.js';
import './users.js';
import './roles.js';
import './members.js';
import './destinations.js';
import './dropped-messages.js';
import './sessions.js';
import { registerResourceHelpCommands } from './help.js';

// Help introspects the registry, so it registers after the resources above.
registerResourceHelpCommands();
