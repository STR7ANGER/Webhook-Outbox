import { tick } from './services/deliverer';

const run = async () => {
  await tick();
  process.exit(0);
};

run().catch((err) => {
  console.error('Worker tick failed', err);
  process.exit(1);
});

