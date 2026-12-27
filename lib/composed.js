import { compareMessages, simpleTokens } from './tokens.js';
import { categories, relaxCount } from './plurals.js';
import { looksUntranslated } from './untranslated.js';

// Apple joins plurals: "%#@files@ in %@" takes a form of "files" for its number.
// Languages may build the sentence in their own way, so the finished sentences are compared.
const part = /%%|%arg|%(?:(\d+)\$)?#@([^@]+)@|%(?:(\d+)\$)?([-+0#]*\d*(?:\.\d+)?(?:hh?|ll?|[qztjL])?[@diouxXfFeEgGaAcCsSp])/gu;

function expand(text, variables, choose) {
  const positions = new Map();
  let slot = 0;
  function fill(value, own, depth) {
    return value.replace(part, (raw, at, name, position, spec) => {
      if (raw === '%%') return raw;
      if (raw === '%arg') return own ? '%' + own.at + '$' + own.spec : raw;
      if (name) {
        const variable = variables.get(name);
        if (!variable || depth > 5) return raw;
        const number = Number(at ?? variable.position) || ++slot;
        positions.set(number, name);
        return fill(choose(name, variable).value, { at: number, spec: variable.spec }, depth + 1);
      }
      if (position) return raw;
      // "%d" inside a form is the number that chose it.
      return '%' + (own && spec.at(-1) === own.spec.at(-1) ? own.at : ++slot) + '$' + spec;
    });
  }
  return { text: fill(text, null, 0), positions };
}

const usual = forms => forms.get('other') ?? [...forms.values()].at(-1);

/** Build a node from a text and its variables: a Map of name to { spec, position, forms, offset, number }, where "number" is how a form writes its number, with a Map of texts as forms. */
export function compose(text, variables, offset) {
  const whole = expand(text, variables, (_, variable) => usual(variable.forms));
  const items = new Map([...variables].map(([name, variable]) => [name, { type: 'object', kind: 'plural', element: 'plist', offset: variable.offset, number: variable.number, spec: variable.spec, position: variable.position,
    items: new Map([...variable.forms].map(([category, form]) => [category, { ...form,
      full: expand(text, variables, (other, { forms }) => other === name ? form : usual(forms)).text }])) }]));
  return { type: 'composed', raw: text, value: whole.text, positions: whole.positions, items, offset };
}

/** The parts of a new translation: { text, variables: [{ name, number, source, forms }] }, with the forms that the language needs. */
export function outline(node, locale) {
  const needed = [...categories(locale) ?? [['one', true]]].filter(([category, uses]) => category === 'one' || uses).map(([category]) => category);
  const forms = ['zero', 'one', 'two', 'few', 'many', 'other'].filter(category => category === 'other' || needed.includes(category));
  return { text: node.raw, variables: [...node.items].map(([name, { items, number }]) => ({ name, number, forms,
    source: Object.fromEntries(forms.map(category => [category, (items.get(category) ?? usual(items)).value])) })) };
}

/** Does this node hold exactly { text, variables: { name: { form: text } } }? */
export function matches(node, { text, variables }) {
  const names = Object.keys(variables);
  return node?.type === 'composed' && node.raw === text && node.items.size === names.length && names.every(name => {
    const items = node.items.get(name)?.items, forms = Object.entries(variables[name]);
    return items?.size === forms.length && forms.every(([category, value]) => items.get(category)?.value === value);
  });
}

const single = node => node.type === 'object' ? single(usual(node.items)) : node;

/** Compare two texts of which at least one is composed. Calls report(code, path, node, fields). */
export function compareComposed(a, b, path, { locale, translated }, report) {
  const source = single(a), tokens = simpleTokens(source.value, { objects: true }), seen = new Map();
  let clean = true;
  function compare(text, own, node, name, category, forms, number) {
    if (source.value.trim() && !text.trim()) { clean = false; return report('blank', own, node); }
    let problem = source.named ? null : compareMessages(source.value, text, 'simple', 'strings');
    if (problem && category) problem = relaxCount(problem, { category }, forms, tokens, true);
    // The source may use a number only to choose a form. A language can still print it.
    const unexpected = problem?.unexpected.filter(raw => !source.positions?.has(Number(/^%(\d+)\$/.exec(raw)?.[1])));
    if (!problem || (!problem.missing.length && !unexpected.length)) return;
    clean = false;
    // A mistake in the shared part would show up in every variable.
    const missing = problem.missing.map(raw => number && b.positions.get(Number(/^%(\d+)\$/.exec(raw)?.[1])) === name ? number : raw);
    const id = JSON.stringify([problem.missing, unexpected]);
    if (seen.has(id) && seen.get(id) !== name) return;
    seen.set(id, name);
    report('placeholder', own, node, { syntax: 'simple', missing, unexpected });
  }
  function variants(node, own, name) {
    for (const [category, form] of node.items) {
      if (form.items) variants(form, [...own, category], category);
      else compare(form.full ?? form.value, [...own, category], form, name, category, categories(locale), node.number);
    }
    if (!node.items.has('other') && !node.items.has('one')) return;
    for (const [category, uses] of categories(locale) ?? []) {
      if (category !== 'one' && uses && !node.items.has(category)) report('plural', [...own, category], node, { category });
    }
  }
  if (b.items) variants(b, path);
  else compare(b.value, path, b);
  if (clean && translated && looksUntranslated(source.value, b.items ? single(b).full ?? single(b).value : b.value)) report('untranslated', path, b);
}
