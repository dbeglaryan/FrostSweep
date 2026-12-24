import type { RuleField } from '../../lib/rules';

// The ids of a rule's controls, by the id of the rule, so the page can put the focus on them.

export function ruleFieldId(rule: string, field: RuleField): string {
  return `rule-${field}-${rule}`;
}

export function ruleEditId(rule: string): string {
  return `rule-edit-${rule}`;
}

export const ADD_RULE_ID = 'add-rule';
