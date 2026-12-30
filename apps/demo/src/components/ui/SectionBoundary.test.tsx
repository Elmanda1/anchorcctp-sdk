import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionBoundary } from './SectionBoundary';

describe('SectionBoundary', () => {
  it('replaces a failed section with an alert and a reload button', () => {
    const boundary = new SectionBoundary({ children: <p>section</p> });
    expect(renderToStaticMarkup(<>{boundary.render()}</>)).toBe('<p>section</p>');
    boundary.state = SectionBoundary.getDerivedStateFromError();
    const html = renderToStaticMarkup(<>{boundary.render()}</>);
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<button type="button"[^>]*>Reload<\/button>/);
    expect(html).not.toContain('section</p>');
  });
});
