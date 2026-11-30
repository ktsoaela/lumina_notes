import React from 'react';
import { describe, expect, it } from 'vitest';
import { extractNodeText, extractTableHeaders } from './ResponsiveTable';

describe('ResponsiveTable helpers', () => {
  it('extracts nested text from React nodes', () => {
    const node = React.createElement(
      'span',
      null,
      'Price ',
      React.createElement('strong', null, '(USD)'),
      42
    );
    expect(extractNodeText(node)).toBe('Price (USD)42');
  });

  it('extracts column headers from thead > tr > th', () => {
    const tableChildren = [
      React.createElement(
        'thead',
        { key: 'h' },
        React.createElement(
          'tr',
          null,
          React.createElement('th', null, 'Feature'),
          React.createElement('th', null, React.createElement('code', null, 'Desktop')),
          React.createElement('th', null, 'Mobile')
        )
      ),
      React.createElement(
        'tbody',
        { key: 'b' },
        React.createElement(
          'tr',
          null,
          React.createElement('td', null, 'Tables'),
          React.createElement('td', null, 'Yes'),
          React.createElement('td', null, 'Yes')
        )
      ),
    ];

    expect(extractTableHeaders(tableChildren)).toEqual(['Feature', 'Desktop', 'Mobile']);
  });
});
