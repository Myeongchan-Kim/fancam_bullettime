import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import FeedbackWidget, { extractVideoIdFromPath } from './FeedbackWidget';

describe('FeedbackWidget', () => {
  it('extracts numeric video_id from /video/:id routes and returns null otherwise', () => {
    expect(extractVideoIdFromPath('/video/2390')).toBe(2390);
    expect(extractVideoIdFromPath('/video/2385/edit')).toBe(2385);
    expect(extractVideoIdFromPath('/')).toBeNull();
    expect(extractVideoIdFromPath('/admin')).toBeNull();
    expect(extractVideoIdFromPath('/video/abc')).toBeNull();
  });

  it('renders the floating launcher button closed by default', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/video/2385']}>
        <FeedbackWidget />
      </MemoryRouter>
    );
    expect(html).toContain('의견 / 제보');
    expect(html).not.toContain('role="dialog"');
  });
});
