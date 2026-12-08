/**
 * Lightning-shaped markup for unit tests (our own minimal stand-in, not copied from Salesforce).
 * A hidden cached tab holds a duplicate form; the visible page holds another; tests may add a modal.
 */
const item = (label: string, inner: string, attrs = '') =>
  `<records-record-layout-item field-label="${label}" ${attrs}><div class="slds-form-element"><span class="slds-form-element__label">${label}</span>${inner}</div></records-record-layout-item>`;

const input = (name: string, label: string, extra = '') =>
  `<lightning-input><label for="i-${name}">${label}</label><input id="i-${name}" name="${name}" type="text" ${extra}></lightning-input>`;

const combo = (label: string, values: string[], name = '') => `
  <lightning-combobox><label>${label}</label>
    <lightning-base-combobox>
      <button type="button" role="combobox" ${name ? `name="${name}"` : ''} aria-label="${label}" onclick="this.nextElementSibling.hidden=false">--None--</button>
      <div role="listbox" hidden>
        ${['', ...values]
          .map(
            (v) =>
              `<lightning-base-combobox-item role="option" data-value="${v}" onclick="const b=this.parentElement.previousElementSibling;b.textContent=this.textContent.trim();this.parentElement.hidden=true">${v || '--None--'}</lightning-base-combobox-item>`,
          )
          .join('')}
      </div>
    </lightning-base-combobox>
  </lightning-combobox>`;

const lookup = (label: string, records: string[]) => `
  <lightning-lookup><lightning-grouped-combobox>
    <label>${label}</label>
    <input type="text" role="combobox" aria-label="${label}"
      oninput="const l=this.nextElementSibling;l.hidden=this.value.length<2;l.querySelectorAll('[data-rec]').forEach(o=>o.hidden=!o.textContent.toLowerCase().includes(this.value.toLowerCase()))">
    <div role="listbox" hidden>
      <div role="option" data-value="actionCreateNew">New ${label}</div>
      ${records.map((r, i) => `<div role="option" data-rec data-value="001${i}" onclick="const inp=this.parentElement.previousElementSibling;inp.value=this.textContent;this.parentElement.hidden=true">${r}</div>`).join('')}
    </div>
  </lightning-grouped-combobox></lightning-lookup>`;

const dual = (label: string, values: string[]) => `
  <lightning-dual-listbox><span>${label}</span>
    <ul role="listbox" aria-label="Available">${values.map((v) => `<li role="option" onclick="this.parentElement.querySelectorAll('[aria-selected]').forEach(o=>o.removeAttribute('aria-selected'));this.setAttribute('aria-selected','true')">${v}</li>`).join('')}</ul>
    <lightning-button-icon><button class="slds-button_icon" title="Move to Chosen" onclick="const ls=this.closest('lightning-dual-listbox').querySelectorAll('[role=listbox]');const s=ls[0].querySelector('[aria-selected]');if(s){s.removeAttribute('aria-selected');ls[1].appendChild(s)}">&gt;</button></lightning-button-icon>
    <lightning-button-icon><button class="slds-button_icon" title="Move to Available" onclick="const ls=this.closest('lightning-dual-listbox').querySelectorAll('[role=listbox]');const s=ls[1].querySelector('[aria-selected]');if(s){s.removeAttribute('aria-selected');ls[0].appendChild(s)}">&lt;</button></lightning-button-icon>
    <ul role="listbox" aria-label="Chosen"></ul>
  </lightning-dual-listbox>`;

export function leadForm(prefix = ''): string {
  return [
    item(
      'Name',
      `<lightning-input-name>
        <lightning-picklist data-field="salutation">${combo('Salutation', ['Mr.', 'Ms.'], 'salutation')}</lightning-picklist>
        <lightning-input data-field="firstName"><label for="${prefix}fn">First Name</label><input id="${prefix}fn" name="firstName"></lightning-input>
        <lightning-input data-field="lastName"><label for="${prefix}ln">Last Name</label><input id="${prefix}ln" name="lastName"></lightning-input>
      </lightning-input-name>`,
    ),
    item('Phone', input('Phone', 'Phone')),
    item('Lead Status', combo('Lead Status', ['Open', 'Working', 'Closed'])),
    item('Annual Revenue', input('AnnualRevenue', 'Annual Revenue', 'role="spinbutton"')),
    item(
      'Start Date',
      `<lightning-datepicker><label for="${prefix}sd">Start Date</label><input id="${prefix}sd" name="Start_Date__c"></lightning-datepicker>`,
    ),
    item(
      'Kickoff',
      `<lightning-datetimepicker><lightning-datepicker><input name="kd"></lightning-datepicker><lightning-timepicker><input role="combobox" name="kt"></lightning-timepicker></lightning-datetimepicker>`,
    ),
    item('Completed', `<input type="checkbox" name="Completed__c">`),
    item('Account', lookup('Account', ['Acme Corp', 'Globex'])),
    item('Regions', dual('Regions', ['North', 'South', 'East'])),
    item(
      'Notes',
      `<lightning-input-rich-text><div class="ql-editor" contenteditable="true"></div></lightning-input-rich-text>`,
    ),
    `<records-record-layout-item><div data-target-selection-name="sfdc:RecordField.Lead.Email">${input('Email', 'Email')}</div></records-record-layout-item>`,
    `<force-record-layout-item><span class="test-id__field-label">Website</span><input type="text" aria-label="Site URL"></force-record-layout-item>`,
    `<div><label for="${prefix}t">Title</label><input id="${prefix}t"></div>`,
    `<button name="SaveEdit">Save</button>`,
  ].join('\n');
}

export function page(modal = false): string {
  return `<!doctype html><html><body>
    <div class="oneContent" style="display:none">${leadForm('h')}</div>
    <div class="oneContent active">${leadForm('v')}</div>
    ${modal ? `<div class="uiModal open"><div class="modal-container">${leadForm('m')}</div></div>` : ''}
  </body></html>`;
}
