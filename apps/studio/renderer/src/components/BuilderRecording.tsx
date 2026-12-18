import { useState } from 'react';
import type { NavigateTarget, TestCase } from '@saral/model';
import { describeProposal, type NavProposal } from '@saral/recorder/navigation';
import type { BuilderStateDto } from '../../../shared/ipc';

export interface SaveOffer {
  stepId: string;
  object: string;
  recordId: string;
}

interface Props {
  builder: BuilderStateDto;
  proposals: NavProposal[];
  offers: SaveOffer[];
  selectedStepId: string | null;
  onBuilder: (s: BuilderStateDto) => void;
  onDismissProposal: (id: string) => void;
  onDismissOffer: (stepId: string) => void;
  onAdded: (test: TestCase, stepId: string) => void;
  /** Show the *Record clicks* switch (the Docked Recorder has it in its More menu). */
  showRecordClicks?: boolean;
}

/** Most proposals kept in the panel; older unanswered ones drop off. */
export const MAX_PROPOSALS = 5;

/**
 * Recording controls above the five Builder sections: "Record clicks" toggle, navigation proposals
 * (accept / ignore) and "store record id" offers after Save.
 */
export function BuilderRecording(p: Props) {
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };
  const show = p.showRecordClicks ?? true;
  if (!show && !p.proposals.length && !p.offers.length && !error) return null;
  return (
    <div className="builder-recording">
      {show && (
        <label className="check" title="Also record left-clicks on buttons as steps">
          <input
            type="checkbox"
            checked={p.builder.recordClicks}
            onChange={(e) =>
              void run(async () =>
                p.onBuilder(await window.saral.builderSetRecordClicks(e.target.checked)),
              )
            }
          />{' '}
          Record clicks
        </label>
      )}
      {p.proposals.map((pr) => (
        <ProposalCard
          key={pr.id}
          proposal={pr}
          onIgnore={() => p.onDismissProposal(pr.id)}
          onAccept={(input) =>
            run(async () => {
              const r = await window.saral.builderAcceptNav(input, p.selectedStepId);
              p.onDismissProposal(pr.id);
              p.onAdded(r.test, r.stepId);
            })
          }
        />
      ))}
      {p.offers.map((o) => (
        <SaveOfferCard
          key={o.stepId}
          offer={o}
          onSkip={() => p.onDismissOffer(o.stepId)}
          onStore={(name) =>
            run(async () => {
              const r = await window.saral.builderStoreRecordId(o.stepId, name, o.recordId);
              p.onDismissOffer(o.stepId);
              p.onAdded(r.test, o.stepId);
            })
          }
        />
      ))}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

function ProposalCard({
  proposal,
  onAccept,
  onIgnore,
}: {
  proposal: NavProposal;
  onAccept: (input: {
    kind: 'navigate' | 'pageContext';
    to?: NavigateTarget;
    page: NavProposal['page'];
  }) => Promise<void>;
  onIgnore: () => void;
}) {
  const [kind, setKind] = useState(proposal.kind);
  const [recordId, setRecordId] = useState(
    proposal.to?.kind === 'record' ? proposal.to.recordId : '',
  );
  const to: NavigateTarget | undefined =
    proposal.to?.kind === 'record' ? { ...proposal.to, recordId } : proposal.to;
  const hardCoded = to?.kind === 'record' && !/^\{.+\}$/.test(recordId.trim());
  const label = describeProposal({ kind, page: proposal.page, ...(to ? { to } : {}) });
  return (
    <div className="builder-card" role="group" aria-label={`Proposal ${label}`}>
      <strong>{label}</strong>
      <div className="row">
        <label className="check">
          <input
            type="radio"
            name={`k_${proposal.id}`}
            checked={kind === 'navigate'}
            disabled={!proposal.to}
            onChange={() => setKind('navigate')}
          />{' '}
          Navigate
        </label>
        <label className="check">
          <input
            type="radio"
            name={`k_${proposal.id}`}
            checked={kind === 'pageContext'}
            onChange={() => setKind('pageContext')}
          />{' '}
          Page context
        </label>
      </div>
      {kind === 'navigate' && to?.kind === 'record' && (
        <label>
          Record id or variable
          <input value={recordId} onChange={(e) => setRecordId(e.target.value)} />
          {hardCoded && (
            <span className="warn" role="note">
              ⚠ Hard-coded record id: use a variable such as {'{LastRecordId}'}
            </span>
          )}
        </label>
      )}
      <div className="row">
        <button
          type="button"
          onClick={() =>
            void onAccept({
              kind,
              page: proposal.page,
              ...(kind === 'navigate' && to ? { to } : {}),
            })
          }
        >
          Accept
        </button>
        <button type="button" onClick={onIgnore}>
          Ignore
        </button>
      </div>
    </div>
  );
}

function SaveOfferCard({
  offer,
  onStore,
  onSkip,
}: {
  offer: SaveOffer;
  onStore: (name: string) => Promise<void>;
  onSkip: () => void;
}) {
  const [name, setName] = useState('LastRecordId');
  return (
    <div className="builder-card" role="group" aria-label="Store record id">
      <strong>
        Saved {offer.object} {offer.recordId}
      </strong>
      <label>
        Store record id in variable
        <input aria-label="Variable name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="row">
        <button
          type="button"
          disabled={!/^[A-Za-z_]\w*$/.test(name)}
          onClick={() => void onStore(name)}
        >
          Store
        </button>
        <button type="button" onClick={onSkip}>
          Skip
        </button>
      </div>
    </div>
  );
}
