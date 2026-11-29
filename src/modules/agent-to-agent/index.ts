/**
 * Agent-to-agent module — inter-agent messaging and on-demand agent creation.
 *
 * Registers one delivery action (`create_agent`). The sibling `channel_type === 'agent'`
 * routing path is NOT a system action — core `delivery.ts` calls
 * `./agent-route.js` when it sees `msg.channel_type === 'agent'`.
 *
 * Host integration points:
 *   - `src/container-runner.ts::spawnContainer` calls `./write-destinations.js`
 *     on every wake.
 *   - `src/delivery.ts::deliverMessage` calls `./agent-route.js`
 *     when `msg.channel_type === 'agent'`.
 */
import { registerDeliveryAction } from '../../delivery.js';
import { handleCreateAgent } from './create-agent.js';

registerDeliveryAction('create_agent', handleCreateAgent);
