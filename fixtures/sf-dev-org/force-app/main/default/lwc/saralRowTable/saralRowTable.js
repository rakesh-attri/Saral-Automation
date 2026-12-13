import { LightningElement } from 'lwc';

// Fixture for M10 e2e: a custom component whose inputs and table live in its shadow tree.
export default class SaralRowTable extends LightningElement {
  note = '';
  rows = [
    { id: 1, task: 'Call back', owner: 'Ann', state: 'Open' },
    { id: 2, task: 'Send quote', owner: 'Bob', state: 'Done' },
  ];

  onNote(e) {
    this.note = e.target.value;
  }

  add() {
    if (!this.note) return;
    this.rows = [
      ...this.rows,
      { id: this.rows.length + 1, task: this.note, owner: 'Me', state: 'Open' },
    ];
    this.note = '';
  }
}
