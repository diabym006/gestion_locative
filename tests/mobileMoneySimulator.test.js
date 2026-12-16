const { EventEmitter } = require('events');
const { createHmac } = require('crypto');

jest.mock('http', () => ({ request: jest.fn() }));

const http = require('http');
const env = require('../src/config/env');
const simulator = require('../src/services/mobileMoneySimulator');

describe('Simulateur mobile money', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    http.request.mockReset();
    http.request.mockImplementation((options, callback) => {
      const request = new EventEmitter();
      request.setTimeout = jest.fn();
      request.end = jest.fn((body) => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.resume = jest.fn();
        callback(response);
        response.emit('end');
        request.options = options;
        request.body = body;
      });
      return request;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('envoie après 3 secondes le JSON et les en-têtes de webhook', async () => {
    const payment = { transactionId: 'uuid-test', montant: 12345 };
    const result = simulator.initiate(payment);

    await jest.advanceTimersByTimeAsync(2999);
    expect(http.request).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await result;

    const [options] = http.request.mock.calls[0];
    const request = http.request.mock.results[0].value;
    const timestamp = options.headers['X-Timestamp'];
    const body = JSON.stringify({ transactionId: 'uuid-test', montant: 12345, statut: 'PAYE' });
    const signature = createHmac('sha256', env.WEBHOOK_SECRET)
      .update(`${timestamp}.${body}`)
      .digest('hex');

    expect(options.path).toBe('/paiements/webhook');
    expect(options.method).toBe('POST');
    expect(options.headers['X-Signature']).toBe(signature);
    expect(JSON.parse(request.body)).toEqual({
      transactionId: 'uuid-test',
      montant: 12345,
      statut: 'PAYE',
    });
  });
});
