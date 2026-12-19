// Everything the care team provides goes in this one file.
// All of it is placeholder until the blank visit form and the list of manual fields arrive:
// staff names, visit types, localities, required fields and the manual list are guesses for practice.
(function (root) {
  const FORM = {
    org: '[Organizația]',
    staff: ['[Asistent 1]', '[Asistent 2]', '[Medic 1]'],
    // words: lower case, no diacritics, the start of the word is enough. The type named first in the sentence wins.
    types: [
      { id: 'evaluare_initiala', label: 'Evaluare inițială', words: ['evaluare initial', 'evaluarea initial', 'prima evaluare', 'prima vizita'] },
      { id: 'evaluare', label: 'Evaluare', words: ['evaluar', 'reevaluar'] },
      { id: 'urgenta', label: 'Urgență', words: ['urgent'] },
      { id: 'telefonica', label: 'Consult telefonic', words: ['telefon'] },
      { id: 'consiliere', label: 'Consiliere', words: ['consilier'] },
      { id: 'livrare', label: 'Livrare de medicamente și materiale', words: ['am dus', 'am adus', 'am livrat', 'livrar'] },
      { id: 'rutina', label: 'Vizită de rutină', words: ['rutin', 'control'] },
    ],
    // Oradea and the communes around it. Replace with the localities the home-care team covers.
    places: ['Oradea', 'Sânmartin', 'Băile Felix', 'Oșorhei', 'Sântandrei', 'Nojorid', 'Paleu', 'Biharia', 'Borș', 'Cetariu', 'Ineu', 'Girișu de Criș', 'Toboliu'],
    // The assistant asks for these, one at a time, when the sentence leaves them out. The day defaults to today.
    required: ['pacient', 'start', 'durata', 'tip'],
    ask: {
      pacient: 'Ce număr are pacientul?',
      start: 'La ce oră a început vizita?',
      durata: 'Cât a durat vizita?',
      tip: 'Ce fel de vizită a fost?',
    },
    // A warning on the page, never a refusal: a visit longer than this many minutes, or dated more than this many days back.
    // Guesses, like the rest: ask the home-care team what is usual.
    limits: { minutes: 240, daysBack: 31 },
    // Shown as "fill in by hand". The assistant has no field for any of these.
    manual: ['Starea pacientului și evaluarea clinică', 'Medicația administrată', 'Semne vitale', 'Proceduri și îngrijiri efectuate'],
    // Only decides when the reminder about manual fields is shown. Lower case, no diacritics, start of the word.
    medicalWords: ['morfin', 'tensiun', 'puls', 'saturati', 'temperatur', 'febr', 'glicemi', 'pansament', 'doza', 'mg', 'ml', 'tratament',
      'injecti', 'perfuzi', 'sonda', 'escar', 'durer', 'medicati', 'administrat', 'fentanil', 'tramadol', 'oxigen', 'cateter', 'plag', 'simptom'],
  };
  // Sent with every recording so the recogniser expects these names. Built from the lists above.
  FORM.hint = `Raport de vizită la domiciliu. Localități: ${FORM.places.join(', ')}. Tipuri de vizită: ${FORM.types.map((t) => t.label.toLowerCase()).join(', ')}.`;
  if (typeof module !== 'undefined' && module.exports) module.exports = FORM; else root.FORM = FORM;
})(typeof self !== 'undefined' ? self : this);
