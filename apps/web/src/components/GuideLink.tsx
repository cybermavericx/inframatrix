import { Link } from 'react-router-dom';
import { Icon } from './Icon';

/** "How this works" link from a screen to its User Guide topic (`topic` = "section/topic#heading"). */
export function GuideLink({ topic, children = 'How this works' }: { topic: string; children?: string }) {
  return (
    <Link to={`/guide/${topic}`} className="guide-link" title="Open the User Guide on this topic">
      <Icon name="info" size={14} /> {children}
    </Link>
  );
}
