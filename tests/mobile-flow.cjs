// Compatibility entry point for the original 320px test.
if(process.argv[2]) process.env.PYTHON=process.argv[2];
process.argv.splice(2, process.argv.length, 'planner');
import('./smoke/run.mjs');
