const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const terms = fs.readFileSync(path.join(__dirname, '..', 'emi-terms.html'), 'utf8');
const options = fs.readFileSync(path.join(__dirname, '..', 'emi-options.html'), 'utf8');

for (const flow of ['trust', 'assam-trust', 'lwks']) {
  test(`${flow} uses the shared EMI options and terms pages`, () => {
    assert.match(options, /payment-page\.js/);
    assert.ok(terms.includes(`'${flow}'`), `shared terms must recognize ${flow}`);
    assert.ok(terms.includes("emiAgreementData:'+flow"), 'agreement storage is selected by flow');
  });
}

test('shared terms render the payee and preserve the selected flow on return', () => {
  assert.match(terms, /data-payee/);
  assert.match(terms, /emi-options\.html/);
  assert.match(terms, /optionsUrl\.searchParams\.set\('flow',flow\)/);
});

test('shared options support the standard tenures and extended admin range', () => {
  const pageScript = fs.readFileSync(path.join(__dirname, '..', 'payment-page.js'), 'utf8');
  assert.match(pageScript, /id="agreementMonths"[\s\S]*?value="4"/);
  assert.match(pageScript, /Array\.from\(\{length:11\}/);
  assert.match(pageScript, /m<=12/);
});

test('payment detail pages without a valid flow return to the payment chooser', () => {
  const paymentScript = fs.readFileSync(path.join(__dirname, '..', 'payment-page.js'), 'utf8');
  for (const page of ['options', 'upi', 'bank', 'emi']) {
    for (const search of ['', '?flow=unknown']) {
      let destination = '';
      const context = {
        URLSearchParams,
        location: { search, replace(value) { destination = value; } },
        window: { PAYMENT_DATA: {} },
        document: { body: { dataset: { page } } }
      };
      vm.runInNewContext(paymentScript, context, { filename: 'payment-page.js' });
      assert.equal(destination, 'payments.html', `${page} with ${search || 'no query'} should return to payments`);
    }
  }
});

test('card payment options use the correct Cashfree checkout for each payee', () => {
  const paymentData = fs.readFileSync(path.join(__dirname, '..', 'payment-data.js'), 'utf8');
  const paymentScript = fs.readFileSync(path.join(__dirname, '..', 'payment-page.js'), 'utf8');
  assert.match(paymentData, /trust:[\s\S]*?cardPaymentUrl: "https:\/\/cfpe\.me\/brtrust"/);
  assert.match(paymentData, /lwks:[\s\S]*?cardPaymentUrl: "https:\/\/cfpe\.me\/lwksbr"/);
  assert.match(paymentScript, /Cashfree's secure payment options/);
  assert.doesNotMatch(paymentData + paymentScript, /razorpay/i);
});

test('EMI terms without a valid flow return to the payment chooser', () => {
  const termsHtml = fs.readFileSync(path.join(__dirname, '..', 'emi-terms.html'), 'utf8');
  const script = [...termsHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
  assert.ok(script, 'emi-terms.html must contain its agreement script');
  for (const search of ['', '?flow=unknown']) {
    let destination = '';
    vm.runInNewContext(script, {
      URL,
      URLSearchParams,
      location: { search, href: 'https://example.test/emi-terms.html', replace(value) { destination = value; } }
    }, { filename: 'emi-terms.html' });
    assert.equal(destination, 'payments.html');
  }
});

test('EMI totals use exact integer arithmetic so customers are not overcharged', () => {
  const termsHtml = fs.readFileSync(path.join(__dirname, '..', 'emi-terms.html'), 'utf8');
  const paymentScript = fs.readFileSync(path.join(__dirname, '..', 'payment-page.js'), 'utf8');
  // 100 * 1.05 is 105.00000000000001 in floating point, which used to push
  // payables such as ₹900 over 6 months up to the next multiple of 6.
  assert.doesNotMatch(termsHtml + paymentScript, /1\+rate\/100/);
  const payable = (p, m) => { const rate = 5 + Math.max(0, m - 3); return Math.ceil(p * (100 + rate) / (100 * m)) * m; };
  assert.ok(paymentScript.includes('Math.ceil(p*(100+rate)/(100*m))*m'));
  assert.ok(termsHtml.includes('Math.ceil(p*(100+rate)/(100*m))*m'));
  assert.equal(payable(900, 6), 972);
  assert.equal(payable(450, 6), 486);
  assert.equal(payable(1000, 3), 1050);
});
