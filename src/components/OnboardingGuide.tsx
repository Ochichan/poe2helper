import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { ONBOARDING_GUIDES, type OnboardingTopic } from './onboardingGuides';

interface OnboardingGuideProps {
  topic: OnboardingTopic;
  checkedSteps: boolean[];
  onToggleStep: (index: number) => void;
}

export function OnboardingGuide({ topic, checkedSteps, onToggleStep }: OnboardingGuideProps) {
  const guide = ONBOARDING_GUIDES[topic];

  return (
    <section className="onboarding-guide" aria-labelledby={`onboarding-guide-${topic}`}>
      <div className="onboarding-guide-heading">
        <div>
          <h3 tabIndex={-1} id={`onboarding-guide-${topic}`}>{guide.title}</h3>
          <p>{guide.summary}</p>
        </div>
        <span className="tag tag-quiet" role="status">확인 {checkedSteps.filter(Boolean).length} / {guide.steps.length}</span>
      </div>

      <ol className="onboarding-checklist">
        {guide.steps.map((step, index) => (
          <li key={step}>
            <button
              type="button"
              className={checkedSteps[index] ? 'is-checked' : ''}
              aria-pressed={Boolean(checkedSteps[index])}
              onClick={() => onToggleStep(index)}
            >
              <CheckCircle2 size={17} aria-hidden="true" />
              <span>{step}</span>
            </button>
          </li>
        ))}
      </ol>

      {guide.caution && (
        <p className="onboarding-caution">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{guide.caution}</span>
        </p>
      )}
    </section>
  );
}
