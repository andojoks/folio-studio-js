// Template registry. Each template: { title, description, sample, docOptions?, render(doc, data, options) }.
import certificate from './certificate.js';
import letter from './letter.js';
import reportCard from './report-card.js';
import transcript from './transcript.js';
import invoice from './invoice.js';
import idCard from './id-card.js';

export const templates = { certificate, letter, 'report-card': reportCard, transcript, invoice, 'id-card': idCard };
