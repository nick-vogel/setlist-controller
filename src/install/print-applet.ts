// Prints the Setlist Controller applet's AppleScript source for this home folder. The install script compiles it with
// `osacompile -s`.
import { homedir } from 'node:os';
import { appletSource } from './applet.ts';

console.log(appletSource({ home: homedir(), nodePath: process.env.SETLIST_NODE ?? process.execPath }));
