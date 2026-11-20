#!/usr/bin/env node
import { listPersonas } from '../src/personas.js';

if (process.argv[2] === 'personas') {
  for (const p of listPersonas()) console.log(`${p.id.padEnd(11)} ${p.name} - ${p.description}`);
} else {
  console.log('usertwin: CLI is under construction. Try: usertwin personas');
}
