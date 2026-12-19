import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { latestSections, MiniMarkdown, parseBlocks } from './miniMarkdown';

describe('MiniMarkdown', () => {
  it('parses headings, paragraphs, lists, code and images', () => {
    const blocks = parseBlocks(
      [
        '# Title',
        'One',
        'line.',
        '',
        '- a',
        '  - a1',
        '- b',
        '  continued',
        '1. first',
        '2. second',
        '```',
        'sf org list',
        '```',
        '![The guide](../screenshots/x.png)',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { kind: 'h', level: 1, text: 'Title' },
      { kind: 'p', text: 'One line.' },
      {
        kind: 'list',
        ordered: false,
        items: [
          { text: 'a', children: ['a1'] },
          { text: 'b continued', children: [] },
        ],
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          { text: 'first', children: [] },
          { text: 'second', children: [] },
        ],
      },
      { kind: 'code', text: 'sf org list' },
      { kind: 'img', alt: 'The guide', src: '../screenshots/x.png' },
    ]);
  });

  it('renders inline marks without HTML injection', () => {
    const onLink = vi.fn();
    render(
      <MiniMarkdown
        text={
          '**Save & Run** runs `the step`, *now*. [Docs](https://example.com) <b>x</b> [file](a.md)'
        }
        onLink={onLink}
        image={() => undefined}
      />,
    );
    expect(screen.getByText('Save & Run').tagName).toBe('STRONG');
    expect(screen.getByText('the step').tagName).toBe('CODE');
    expect(screen.getByText('now').tagName).toBe('EM');
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(/<b>x<\/b>/)).toBeTruthy();
    fireEvent.click(screen.getByText('Docs'));
    expect(onLink).toHaveBeenCalledWith('https://example.com');
    expect(screen.getByText('file').tagName).toBe('SPAN');
  });

  it('shows an image it can resolve, else its alt text', () => {
    const { rerender } = render(
      <MiniMarkdown text="![Step card](s.png)" image={(s) => `/img/${s}`} />,
    );
    expect(screen.getByRole('img', { name: 'Step card' }).getAttribute('src')).toBe('/img/s.png');
    rerender(<MiniMarkdown text="![Step card](s.png)" image={() => undefined} />);
    expect(screen.getByText('[Step card]')).toBeTruthy();
  });

  it('takes the newest CHANGELOG sections first', () => {
    const log = '# Changelog\n\nintro\n\n## M1\n- a\n\n## M2\n- b\n\n## M3\n- c\n';
    const s = latestSections(log, 2);
    expect(s.indexOf('## M3')).toBeLessThan(s.indexOf('## M2'));
    expect(s).not.toContain('M1');
  });
});
