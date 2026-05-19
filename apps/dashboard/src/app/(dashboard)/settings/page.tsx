'use client';

import { useState, useEffect } from 'react';
import {
  Save, CheckCircle, Plus, X, Bot, Palette, Brain,
  ShieldAlert, MessageSquareText, ChevronDown, ChevronUp, Sparkles, BookOpen
} from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';

// ── Types ──────────────────────────────────────────────────

interface BehaviorRule {
  trigger: string;
  action: string;
}

interface FaqEntry {
  question: string;
  answer: string;
}

interface Settings {
  persona: string;
  tone: string;
  language: string;
  primaryColor: string;
  greeting: string;
  escalationEmail: string;
  businessDescription: string;
  productCategories: string[];
  customInstructions: string;
  restrictedTopics: string[];
  fallbackResponse: string;
  offerAlternatives: boolean;
  behaviorRules: BehaviorRule[];
  faqs: FaqEntry[];
}

const defaultSettings: Settings = {
  persona: 'AI Assistant',
  tone: 'friendly',
  language: 'en',
  primaryColor: '#2563eb',
  greeting: 'Hi! How can I help you today?',
  escalationEmail: '',
  businessDescription: '',
  productCategories: [],
  customInstructions: '',
  restrictedTopics: [],
  fallbackResponse: '',
  offerAlternatives: true,
  behaviorRules: [],
  faqs: [],
};

// ── Section tabs ───────────────────────────────────────────

type TabKey = 'personality' | 'training' | 'behavior' | 'faqs';

const tabs: { key: TabKey; label: string; icon: React.ReactNode; desc: string }[] = [
  { key: 'personality', label: 'Personality', icon: <Bot size={18} />, desc: 'Name, tone & appearance' },
  { key: 'training', label: 'Agent Training', icon: <Brain size={18} />, desc: 'Teach your chatbot' },
  { key: 'behavior', label: 'Rules & Limits', icon: <ShieldAlert size={18} />, desc: 'Control what it says' },
  { key: 'faqs', label: 'Custom FAQs', icon: <BookOpen size={18} />, desc: 'Pre-set answers' },
];

// ── Main component ─────────────────────────────────────────

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Settings>(defaultSettings);
  const [saved, setSaved] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('personality');

  const { data, isLoading } = useQuery<Settings>({
    queryKey: ['settings'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/settings');
      return data.data;
    },
  });

  useEffect(() => {
    if (data) setForm({ ...defaultSettings, ...data });
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: async (values: Settings) => {
      // Clean form: strip empty optional strings, filter empty rules/faqs
      const cleaned = {
        ...values,
        escalationEmail: values.escalationEmail || undefined,
        businessDescription: values.businessDescription || undefined,
        customInstructions: values.customInstructions || undefined,
        fallbackResponse: values.fallbackResponse || undefined,
        productCategories: values.productCategories.filter(Boolean),
        restrictedTopics: values.restrictedTopics.filter(Boolean),
        behaviorRules: values.behaviorRules.filter(r => r.trigger.trim() && r.action.trim()),
        faqs: values.faqs.filter(f => f.question.trim() && f.answer.trim()),
      };
      const { data } = await apiClient.patch('/api/settings', cleaned);
      return data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
  });

  const inputClass =
    'w-full bg-secondary border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-50 transition-colors';
  const labelClass = 'block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wide';
  const hintClass = 'text-xs text-muted-foreground mt-1.5';

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="h-8 w-48 bg-secondary rounded animate-pulse" />
        <div className="h-12 w-full bg-secondary rounded-xl animate-pulse" />
        <div className="bg-card border border-border rounded-xl p-6 space-y-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 bg-secondary rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Settings</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure your chatbot's personality, train it with your business knowledge, and set behavioral rules.
          </p>
        </div>
        <SaveButton
          onSave={() => saveMutation.mutate(form)}
          isPending={saveMutation.isPending}
          saved={saved}
          isError={saveMutation.isError}
          errorMsg={saveMutation.error ? String((saveMutation.error as any)?.response?.data?.error || saveMutation.error.message) : undefined}
        />
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-2 bg-secondary/50 p-1 rounded-xl border border-border">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all flex-1
              ${activeTab === tab.key
                ? 'bg-card text-foreground shadow-sm border border-border'
                : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
          >
            {tab.icon}
            <div className="text-left hidden sm:block">
              <div className="leading-tight">{tab.label}</div>
              <div className="text-[10px] font-normal opacity-60">{tab.desc}</div>
            </div>
            <div className="sm:hidden">{tab.label}</div>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="min-h-[400px]">
        {activeTab === 'personality' && (
          <PersonalityTab form={form} setForm={setForm} inputClass={inputClass} labelClass={labelClass} hintClass={hintClass} />
        )}
        {activeTab === 'training' && (
          <TrainingTab form={form} setForm={setForm} inputClass={inputClass} labelClass={labelClass} hintClass={hintClass} />
        )}
        {activeTab === 'behavior' && (
          <BehaviorTab form={form} setForm={setForm} inputClass={inputClass} labelClass={labelClass} hintClass={hintClass} />
        )}
        {activeTab === 'faqs' && (
          <FaqsTab form={form} setForm={setForm} inputClass={inputClass} labelClass={labelClass} hintClass={hintClass} />
        )}
      </div>

      {/* Bottom save bar (mobile-friendly) */}
      <div className="sticky bottom-4 sm:hidden">
        <SaveButton
          onSave={() => saveMutation.mutate(form)}
          isPending={saveMutation.isPending}
          saved={saved}
          isError={saveMutation.isError}
          fullWidth
        />
      </div>
    </div>
  );
}

// ── Save Button ────────────────────────────────────────────

function SaveButton({
  onSave, isPending, saved, isError, fullWidth, errorMsg,
}: {
  onSave: () => void;
  isPending: boolean;
  saved: boolean;
  isError: boolean;
  fullWidth?: boolean;
  errorMsg?: string;
}) {
  return (
    <div className={`flex items-center gap-3 ${fullWidth ? 'w-full' : ''}`}>
      <button
        onClick={onSave}
        disabled={isPending}
        className={`flex items-center justify-center gap-2 bg-primary text-primary-foreground px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm ${fullWidth ? 'w-full' : ''}`}
      >
        {isPending ? (
          <>
            <div className="w-3.5 h-3.5 border-2 border-primary-foreground/40 border-t-primary-foreground rounded-full animate-spin" />
            Saving...
          </>
        ) : saved ? (
          <>
            <CheckCircle size={15} />
            Saved!
          </>
        ) : (
          <>
            <Save size={15} />
            Save Changes
          </>
        )}
      </button>
      {isError && !fullWidth && (
        <span className="text-sm text-red-400">{errorMsg || 'Failed to save'}</span>
      )}
    </div>
  );
}

// ── Tab Props ──────────────────────────────────────────────

interface TabProps {
  form: Settings;
  setForm: React.Dispatch<React.SetStateAction<Settings>>;
  inputClass: string;
  labelClass: string;
  hintClass: string;
}

// ── Personality Tab ────────────────────────────────────────

function PersonalityTab({ form, setForm, inputClass, labelClass, hintClass }: TabProps) {
  return (
    <div className="space-y-5">
      <SectionCard title="Bot Identity" subtitle="How your chatbot presents itself to customers">
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className={labelClass}>Bot Name</label>
            <input
              value={form.persona}
              onChange={e => setForm(s => ({ ...s, persona: e.target.value }))}
              placeholder="AI Assistant"
              className={inputClass}
            />
            <p className={hintClass}>Displayed in the chat widget header</p>
          </div>

          <div>
            <label className={labelClass}>Tone</label>
            <select
              value={form.tone}
              onChange={e => setForm(s => ({ ...s, tone: e.target.value }))}
              className={inputClass}
            >
              <option value="friendly">Friendly & Conversational</option>
              <option value="professional">Professional & Formal</option>
              <option value="concise">Concise & Direct</option>
            </select>
            <p className={hintClass}>Sets the overall communication style</p>
          </div>
        </div>

        <div>
          <label className={labelClass}>Language</label>
          <select
            value={form.language}
            onChange={e => setForm(s => ({ ...s, language: e.target.value }))}
            className={inputClass}
          >
            <option value="en">English</option>
            <option value="es">Spanish (Espanol)</option>
            <option value="fr">French (Francais)</option>
            <option value="de">German (Deutsch)</option>
            <option value="pt">Portuguese (Portugues)</option>
            <option value="hi">Hindi</option>
            <option value="ar">Arabic</option>
          </select>
        </div>

        <div>
          <label className={labelClass}>Greeting Message</label>
          <textarea
            value={form.greeting}
            onChange={e => setForm(s => ({ ...s, greeting: e.target.value }))}
            rows={2}
            placeholder="Hi! How can I help you today?"
            className={`${inputClass} resize-none`}
          />
          <p className={hintClass}>First message customers see when they open the chat</p>
        </div>
      </SectionCard>

      <SectionCard title="Appearance" subtitle="Customize how the widget looks">
        <div>
          <label className={labelClass}>Widget Primary Color</label>
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={form.primaryColor}
              onChange={e => setForm(s => ({ ...s, primaryColor: e.target.value }))}
              className="w-10 h-10 rounded-lg border border-border cursor-pointer bg-secondary"
            />
            <input
              value={form.primaryColor}
              onChange={e => setForm(s => ({ ...s, primaryColor: e.target.value }))}
              placeholder="#2563eb"
              className={`flex-1 ${inputClass} font-mono`}
            />
            <div className="w-20 h-10 rounded-lg" style={{ backgroundColor: form.primaryColor }} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Escalation" subtitle="Fallback for unresolved conversations">
        <div>
          <label className={labelClass}>Escalation Email</label>
          <input
            type="email"
            value={form.escalationEmail}
            onChange={e => setForm(s => ({ ...s, escalationEmail: e.target.value }))}
            placeholder="support@yourstore.com"
            className={inputClass}
          />
          <p className={hintClass}>Unresolved chats will be forwarded to this email</p>
        </div>
      </SectionCard>
    </div>
  );
}

// ── Training Tab ───────────────────────────────────────────

function TrainingTab({ form, setForm, inputClass, labelClass, hintClass }: TabProps) {
  const [catInput, setCatInput] = useState('');

  const addCategory = () => {
    const trimmed = catInput.trim();
    if (trimmed && !form.productCategories.includes(trimmed)) {
      setForm(s => ({ ...s, productCategories: [...s.productCategories, trimmed] }));
      setCatInput('');
    }
  };

  const removeCategory = (idx: number) => {
    setForm(s => ({ ...s, productCategories: s.productCategories.filter((_, i) => i !== idx) }));
  };

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-r from-primary/10 via-primary/5 to-transparent border border-primary/20 rounded-xl p-4 flex items-start gap-3">
        <Sparkles size={20} className="text-primary mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-medium text-foreground">Train Your AI Agent</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Everything you configure here directly shapes how your chatbot responds to customers.
            The more context you provide, the smarter and more accurate your agent becomes.
          </p>
        </div>
      </div>

      <SectionCard title="Business Description" subtitle="Tell your chatbot what your store is about">
        <div>
          <label className={labelClass}>What does your store sell?</label>
          <textarea
            value={form.businessDescription}
            onChange={e => setForm(s => ({ ...s, businessDescription: e.target.value }))}
            rows={4}
            placeholder="We are a premium skateboard shop specializing in custom decks, trucks, wheels, and protective gear. We've been in business since 2015 and pride ourselves on expert knowledge and quality brands like Element, Santa Cruz, and Independent."
            className={`${inputClass} resize-none`}
          />
          <p className={hintClass}>
            Be specific — include your niche, brand names, specialties, and what makes your store unique
          </p>
        </div>
      </SectionCard>

      <SectionCard title="Product Categories" subtitle="What types of products do you carry? This helps the bot stay on-topic and not recommend irrelevant items.">
        <div>
          <label className={labelClass}>Categories</label>
          <div className="flex gap-2">
            <input
              value={catInput}
              onChange={e => setCatInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCategory(); }}}
              placeholder="e.g. Skateboards, Helmets, Wheels..."
              className={`flex-1 ${inputClass}`}
            />
            <button
              onClick={addCategory}
              disabled={!catInput.trim()}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              <Plus size={14} /> Add
            </button>
          </div>

          {form.productCategories.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-3">
              {form.productCategories.map((cat, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 bg-primary/10 text-primary border border-primary/20 px-3 py-1.5 rounded-full text-xs font-medium"
                >
                  {cat}
                  <button
                    onClick={() => removeCategory(idx)}
                    className="hover:bg-primary/20 rounded-full p-0.5 transition-colors"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {form.productCategories.length === 0 && (
            <p className="text-xs text-muted-foreground/60 mt-2 italic">
              No categories added yet. Add categories so your bot knows what you sell and won't suggest unrelated products.
            </p>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Custom Instructions" subtitle="Give your chatbot specific instructions on how to behave">
        <div>
          <label className={labelClass}>Instructions for the AI</label>
          <textarea
            value={form.customInstructions}
            onChange={e => setForm(s => ({ ...s, customInstructions: e.target.value }))}
            rows={6}
            placeholder={`Examples of instructions you can give:\n\n- Always recommend our best-seller "Pro Deck X" when someone asks about beginner boards\n- Mention our free shipping on orders over $50\n- If someone asks about returns, emphasize our 30-day hassle-free return policy\n- Never compare our products with competitor brands\n- Always ask what skill level the customer is before recommending products`}
            className={`${inputClass} resize-none`}
          />
          <div className="flex items-center justify-between mt-1.5">
            <p className={hintClass}>
              These instructions are injected directly into the AI's behavior. Be specific and clear.
            </p>
            <span className="text-xs text-muted-foreground">
              {form.customInstructions.length} / 5000
            </span>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

// ── Behavior Tab ───────────────────────────────────────────

function BehaviorTab({ form, setForm, inputClass, labelClass, hintClass }: TabProps) {
  const [topicInput, setTopicInput] = useState('');

  const addTopic = () => {
    const trimmed = topicInput.trim();
    if (trimmed && !form.restrictedTopics.includes(trimmed)) {
      setForm(s => ({ ...s, restrictedTopics: [...s.restrictedTopics, trimmed] }));
      setTopicInput('');
    }
  };

  const removeTopic = (idx: number) => {
    setForm(s => ({ ...s, restrictedTopics: s.restrictedTopics.filter((_, i) => i !== idx) }));
  };

  const addRule = () => {
    setForm(s => ({ ...s, behaviorRules: [...s.behaviorRules, { trigger: '', action: '' }] }));
  };

  const updateRule = (idx: number, field: 'trigger' | 'action', value: string) => {
    setForm(s => ({
      ...s,
      behaviorRules: s.behaviorRules.map((r, i) => i === idx ? { ...r, [field]: value } : r),
    }));
  };

  const removeRule = (idx: number) => {
    setForm(s => ({ ...s, behaviorRules: s.behaviorRules.filter((_, i) => i !== idx) }));
  };

  return (
    <div className="space-y-5">
      <SectionCard title="Response Behavior" subtitle="Control how the chatbot handles different situations">
        <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg border border-border">
          <div>
            <p className="text-sm font-medium text-foreground">Suggest Alternatives</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              When a customer asks for something you don't sell, suggest related products you do have
            </p>
          </div>
          <button
            onClick={() => setForm(s => ({ ...s, offerAlternatives: !s.offerAlternatives }))}
            className={`relative w-11 h-6 rounded-full transition-colors ${form.offerAlternatives ? 'bg-primary' : 'bg-muted'}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${form.offerAlternatives ? 'translate-x-5' : ''}`}
            />
          </button>
        </div>

        <div>
          <label className={labelClass}>Fallback Response</label>
          <textarea
            value={form.fallbackResponse}
            onChange={e => setForm(s => ({ ...s, fallbackResponse: e.target.value }))}
            rows={3}
            placeholder="I don't have that specific information right now, but I'd love to help! You can reach our support team who can look into this further for you."
            className={`${inputClass} resize-none`}
          />
          <p className={hintClass}>
            What the bot says when it can't find a relevant answer. Leave empty for default.
          </p>
        </div>
      </SectionCard>

      <SectionCard title="Restricted Topics" subtitle="Topics the bot should avoid discussing entirely">
        <div>
          <div className="flex gap-2">
            <input
              value={topicInput}
              onChange={e => setTopicInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTopic(); }}}
              placeholder="e.g. Competitor pricing, Political topics, Medical advice..."
              className={`flex-1 ${inputClass}`}
            />
            <button
              onClick={addTopic}
              disabled={!topicInput.trim()}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-red-500/10 text-red-400 border border-red-500/20 rounded-lg text-sm font-medium hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              <Plus size={14} /> Block
            </button>
          </div>

          {form.restrictedTopics.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-3">
              {form.restrictedTopics.map((topic, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 bg-red-500/10 text-red-400 border border-red-500/20 px-3 py-1.5 rounded-full text-xs font-medium"
                >
                  <ShieldAlert size={11} />
                  {topic}
                  <button
                    onClick={() => removeTopic(idx)}
                    className="hover:bg-red-500/20 rounded-full p-0.5 transition-colors"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="Behavior Rules"
        subtitle="Define specific trigger-action rules for the bot"
        action={
          <button
            onClick={addRule}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/10 text-primary rounded-lg text-xs font-medium hover:bg-primary/20 transition-colors"
          >
            <Plus size={12} /> Add Rule
          </button>
        }
      >
        {form.behaviorRules.length === 0 ? (
          <div className="text-center py-6 text-muted-foreground">
            <MessageSquareText size={28} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm">No behavior rules yet</p>
            <p className="text-xs mt-1">Add rules like "When customer asks about shipping → Tell them we offer free shipping over $50"</p>
          </div>
        ) : (
          <div className="space-y-3">
            {form.behaviorRules.map((rule, idx) => (
              <div key={idx} className="p-3 bg-secondary/50 rounded-lg border border-border space-y-2.5 group">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Rule {idx + 1}</span>
                  <button
                    onClick={() => removeRule(idx)}
                    className="text-muted-foreground hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground mb-1 block">When this happens...</label>
                  <input
                    value={rule.trigger}
                    onChange={e => updateRule(idx, 'trigger', e.target.value)}
                    placeholder="e.g. Customer asks about returns"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground mb-1 block">Then do this...</label>
                  <input
                    value={rule.action}
                    onChange={e => updateRule(idx, 'action', e.target.value)}
                    placeholder="e.g. Mention our 30-day return policy and link to returns page"
                    className={inputClass}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ── FAQs Tab ───────────────────────────────────────────────

function FaqsTab({ form, setForm, inputClass, labelClass, hintClass }: TabProps) {
  const addFaq = () => {
    setForm(s => ({ ...s, faqs: [...s.faqs, { question: '', answer: '' }] }));
  };

  const updateFaq = (idx: number, field: 'question' | 'answer', value: string) => {
    setForm(s => ({
      ...s,
      faqs: s.faqs.map((f, i) => i === idx ? { ...f, [field]: value } : f),
    }));
  };

  const removeFaq = (idx: number) => {
    setForm(s => ({ ...s, faqs: s.faqs.filter((_, i) => i !== idx) }));
  };

  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-r from-primary/10 via-primary/5 to-transparent border border-primary/20 rounded-xl p-4 flex items-start gap-3">
        <BookOpen size={20} className="text-primary mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-medium text-foreground">Custom FAQ Knowledge</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Add question-answer pairs that your chatbot should know by heart.
            When a customer asks a matching question, the bot will use your exact answer.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {form.faqs.length} FAQ{form.faqs.length !== 1 ? 's' : ''} configured
        </p>
        <button
          onClick={addFaq}
          className="flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          <Plus size={14} /> Add FAQ
        </button>
      </div>

      {form.faqs.length === 0 ? (
        <div className="text-center py-12 bg-card border border-border rounded-xl border-dashed">
          <MessageSquareText size={36} className="mx-auto mb-3 text-muted-foreground/30" />
          <p className="text-sm text-muted-foreground">No FAQs added yet</p>
          <p className="text-xs text-muted-foreground/60 mt-1 max-w-sm mx-auto">
            Add common questions and their answers so your chatbot can respond instantly and accurately.
          </p>
          <button
            onClick={addFaq}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-primary/10 text-primary rounded-lg text-sm font-medium hover:bg-primary/20 transition-colors"
          >
            <Plus size={14} /> Add your first FAQ
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {form.faqs.map((faq, idx) => {
            const isExpanded = expandedFaq === idx || !faq.question;
            return (
              <div key={idx} className="bg-card border border-border rounded-xl overflow-hidden">
                <div
                  className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-secondary/30 transition-colors"
                  onClick={() => setExpandedFaq(isExpanded && faq.question ? null : idx)}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 h-6 bg-primary/10 text-primary rounded-full flex items-center justify-center text-xs font-bold shrink-0">
                      {idx + 1}
                    </span>
                    <p className="text-sm font-medium text-foreground truncate">
                      {faq.question || 'New question...'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={e => { e.stopPropagation(); removeFaq(idx); }}
                      className="text-muted-foreground hover:text-red-400 p-1 transition-colors"
                    >
                      <X size={14} />
                    </button>
                    {isExpanded ? <ChevronUp size={14} className="text-muted-foreground" /> : <ChevronDown size={14} className="text-muted-foreground" />}
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 space-y-3 border-t border-border pt-3">
                    <div>
                      <label className={labelClass}>Question</label>
                      <input
                        value={faq.question}
                        onChange={e => updateFaq(idx, 'question', e.target.value)}
                        placeholder="e.g. What is your return policy?"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Answer</label>
                      <textarea
                        value={faq.answer}
                        onChange={e => updateFaq(idx, 'answer', e.target.value)}
                        rows={3}
                        placeholder="e.g. We offer a 30-day hassle-free return policy on all unused items. Simply contact us at support@store.com with your order number and we'll process your return within 2 business days."
                        className={`${inputClass} resize-none`}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Shared Card Component ──────────────────────────────────

function SectionCard({
  title, subtitle, action, children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}
