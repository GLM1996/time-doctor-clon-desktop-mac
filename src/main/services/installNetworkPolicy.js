import dns from 'node:dns';
import net from 'node:net';
import { configureNetworkFamily } from './networkPolicy.js';

// Imported by index.js before any service opens a connection.
configureNetworkFamily({ dns, net });
