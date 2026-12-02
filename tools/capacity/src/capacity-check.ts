import { CapacityArgs } from './capacity-args.js';
import { CapacityRunner } from './capacity-runner.js';

const options = new CapacityArgs().parse(process.argv.slice(2));
console.log(await new CapacityRunner(options).run());
