'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const slider = $('threshold');
  const labels = {
    truePositive: 'Found',
    trueNegative: 'Context',
    falseNegative: 'Missed',
    falsePositive: 'False alarm',
  };
  function update() {
    const result = Benchmark.compare(slider.valueAsNumber / 100);
    const { truePositive: hits, falseNegative: misses, falsePositive: extra, rows } = result;
    $('cutoff').textContent = result.threshold.toFixed(2);
    slider.setAttribute('aria-valuetext', result.threshold.toFixed(2));
    $('caught').textContent = hits + '/' + (hits + misses);
    $('missed').textContent = misses;
    $('alarms').textContent = extra;
    $('workload').textContent = hits + extra;
    const filter = $('viewLines').value;
    const selected = rows.filter(
      (row) => filter === 'all' || (filter === 'errors' ? row.flag !== row.expected : row.outcome === filter),
    );
    $('sampleTitle').textContent =
      (selected.length === 1 ? '1 line' : selected.length + ' lines') + ' · Score';
    const examples = selected.map((row) => {
      const li = document.createElement('li');
      const label = document.createElement('b');
      label.textContent = labels[row.outcome];
      if (row.flag !== row.expected) label.className = 'disputed';
      const sentence = document.createElement('span');
      sentence.textContent = row.text;
      const value = document.createElement('span');
      value.className = 'score';
      value.textContent = row.score.toFixed(3);
      li.append(label, sentence, value);
      return li;
    });
    if (!examples.length) {
      const li = document.createElement('li');
      li.textContent = 'No examples match this filter.';
      examples.push(li);
    }
    $('modelLines').replaceChildren(...examples);
    $('modelLines').scrollTop = 0;
  }
  function reset() {
    slider.value = Math.round(Screening.threshold * 100);
    $('viewLines').value = 'errors';
    update();
  }
  slider.oninput = update;
  $('resetModel').onclick = reset;
  $('viewLines').onchange = update;
  $('tryModel').onclick = () => {
    reset();
    $('model').showModal();
    $('model').scrollTop = 0;
  };
})();
