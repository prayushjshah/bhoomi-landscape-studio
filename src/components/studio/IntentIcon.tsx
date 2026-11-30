import { Apple, Droplets, EyeOff, Flower2, Mountain, Sprout, TreePine, Umbrella } from 'lucide-react';
import type { Intent } from '../../../shared/types';

export function IntentIcon({ intent, size = 14 }: { intent: Intent; size?: number }) {
  const p = { size, strokeWidth: 1.8 };
  switch (intent) {
    case 'avenue':
      return <TreePine {...p} />;
    case 'privacy_screen':
      return <EyeOff {...p} />;
    case 'shade':
      return <Umbrella {...p} />;
    case 'ornamental':
      return <Flower2 {...p} />;
    case 'edible':
      return <Apple {...p} />;
    case 'erosion_control':
      return <Mountain {...p} />;
    case 'bioswale':
      return <Droplets {...p} />;
    case 'open_lawn':
      return <Sprout {...p} />;
  }
}
