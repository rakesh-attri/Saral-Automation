import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ValueEditor } from './common';
import { ExpressionContext, suggest } from './expressions';

const scope = { variables: ['LeadName', 'leadId', 'Other'], fields: ['LastName', 'Company'] };

function Editor({ initial = '' }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <ExpressionContext.Provider value={scope}>
      <ValueEditor label="Value" value={v} onChange={setV} />
    </ExpressionContext.Provider>
  );
}

const type = (text: string) =>
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: text } });
const options = () =>
  within(screen.getByRole('listbox', { name: 'Suggestions for Value' }))
    .getAllByRole('option')
    .map((o) => o.textContent?.replace(/\s*(variable|function|keyword|field)$/, ''));

describe('expression content assist', () => {
  it('typing {Lea suggests in-scope variables; Enter inserts the picked one', () => {
    render(<Editor />);
    type('Hello {Lea');
    expect(options()).toEqual(['LeadName', 'leadId']);
    fireEvent.keyDown(screen.getByLabelText('Value'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByLabelText('Value'), { key: 'Enter' });
    expect(screen.getByLabelText('Value')).toHaveValue('Hello {leadId');
  });

  it('Date suggests the date functions; fields come from the Metadata Cache', () => {
    render(<Editor />);
    type('{Date');
    expect(options()).toEqual(['DateAdd()', 'DateFormat()', 'DateParse()']);
    type('{Comp');
    expect(options()).toEqual(['Company']);
    type('plain text');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a broken expression shows an error before save', () => {
    render(<Editor initial="{Count(rows)}" />);
    expect(screen.getByLabelText('Value')).not.toHaveAttribute('aria-invalid');
    type('{DateAdd(TODAY, }');
    expect(screen.getByLabelText('Value')).toHaveAttribute('aria-invalid', 'true');
    expect(document.querySelector('.field-error')?.textContent).toBeTruthy();
  });

  it('suggests nothing inside a string literal or after a closed brace', () => {
    expect(suggest("{If(x, 'Lea", 11, scope)).toBeNull();
    expect(suggest('{x} Lea', 7, scope)).toBeNull();
    expect(suggest('{TO', 3, scope)?.items.map((i) => i.label)).toEqual(['Today()', 'TODAY']);
  });
});
