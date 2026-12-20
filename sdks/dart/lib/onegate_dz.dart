import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;

class OneGateException implements Exception {
  final String message;
  final String code;
  final String? provider;
  final int? statusCode;
  final bool retryable;

  OneGateException(
    this.message, {
    required this.code,
    this.provider,
    this.statusCode,
    this.retryable = false,
  });

  @override
  String toString() => 'OneGateException($code): $message';
}

class CreatePaymentInput {
  final num amount;
  final String successUrl;
  final String? orderId;
  final String? description;
  final String? failureUrl;
  final String? webhookUrl;
  final String locale;

  const CreatePaymentInput({
    required this.amount,
    required this.successUrl,
    this.orderId,
    this.description,
    this.failureUrl,
    this.webhookUrl,
    this.locale = 'fr',
  });
}

class PaymentSession {
  final String id;
  final String provider;
  final String checkoutUrl;
  final String status;
  final num amount;
  final String currency;

  const PaymentSession({
    required this.id,
    required this.provider,
    required this.checkoutUrl,
    required this.status,
    required this.amount,
    this.currency = 'DZD',
  });
}

class PaymentVerification {
  final String id;
  final String provider;
  final String status;
  final bool paid;
  final num amount;
  final String currency;

  const PaymentVerification({
    required this.id,
    required this.provider,
    required this.status,
    required this.paid,
    required this.amount,
    this.currency = 'DZD',
  });
}

abstract class OneGateAdapter {
  String get provider;
  Future<PaymentSession> createPayment(CreatePaymentInput input);
  Future<PaymentVerification> verifyPayment(String paymentId);
}

bool verifyHmacSha256(String rawBody, String signature, String secret) {
  if (signature.isEmpty || secret.isEmpty) return false;
  final normalized = signature.trim().replaceFirst(RegExp(r'^sha256=', caseSensitive: false), '');
  final hmac = Hmac(sha256, utf8.encode(secret));
  final expected = hmac.convert(utf8.encode(rawBody)).toString();
  if (normalized.length != expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) {
    diff |= expected.codeUnitAt(i) ^ normalized.codeUnitAt(i);
  }
  return diff == 0;
}

class OneGateClient {
  final List<OneGateAdapter> adapters;
  final bool enableFallback;
  late final Map<String, OneGateAdapter> _byProvider;

  OneGateClient(this.adapters, {this.enableFallback = false}) {
    if (adapters.isEmpty) {
      throw OneGateException('At least one adapter is required.', code: 'INVALID_INPUT');
    }
    _byProvider = {for (final a in adapters) a.provider: a};
  }

  Future<PaymentSession> createPayment(CreatePaymentInput input, {String? preferredProvider}) async {
    if (input.amount <= 0) {
      throw OneGateException('Amount must be positive.', code: 'INVALID_INPUT');
    }
    final uri = Uri.tryParse(input.successUrl);
    if (uri == null || !uri.hasScheme || !uri.hasAuthority) {
      throw OneGateException('successUrl must be a valid URL.', code: 'INVALID_INPUT');
    }

    final ordered = preferredProvider != null
        ? [_byProvider[preferredProvider] ?? (throw OneGateException('Unknown provider', code: 'INVALID_INPUT'))]
        : (enableFallback ? adapters : [adapters.first]);

    OneGateException? lastError;
    for (final adapter in ordered) {
      try {
        return await adapter.createPayment(input);
      } on OneGateException catch (e) {
        if (!enableFallback || !e.retryable) rethrow;
        lastError = e;
      }
    }
    throw OneGateException(
      'All providers failed.',
      code: 'ALL_PROVIDERS_FAILED',
      provider: lastError?.provider,
      retryable: true,
    );
  }

  Future<PaymentVerification> verifyPayment(String paymentId, {String? provider}) {
    final adapter = provider != null
        ? (_byProvider[provider] ?? (throw OneGateException('Unknown provider', code: 'INVALID_INPUT')))
        : adapters.first;
    return adapter.verifyPayment(paymentId);
  }
}

class ChargilyAdapter implements OneGateAdapter {
  @override
  final String provider = 'chargily';
  final String apiKey;
  final String baseUrl;
  final http.Client _client;

  ChargilyAdapter({
    required this.apiKey,
    String mode = 'sandbox',
    http.Client? client,
  })  : baseUrl = mode == 'sandbox'
            ? 'https://pay.chargily.net/test/api/v2'
            : 'https://pay.chargily.net/api/v2',
        _client = client ?? http.Client();

  @override
  Future<PaymentSession> createPayment(CreatePaymentInput input) async {
    final resp = await _client.post(
      Uri.parse('$baseUrl/checkouts'),
      headers: {
        'Authorization': 'Bearer $apiKey',
        'Content-Type': 'application/json',
      },
      body: jsonEncode({
        'amount': input.amount,
        'currency': 'dzd',
        'success_url': input.successUrl,
        if (input.orderId != null) 'metadata': {'orderId': input.orderId},
      }),
    );
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode >= 400) {
      throw OneGateException(
        (data['message'] ?? 'Chargily error ${resp.statusCode}').toString(),
        code: resp.statusCode == 401 ? 'AUTH_ERROR' : 'PROVIDER_UNAVAILABLE',
        provider: provider,
        statusCode: resp.statusCode,
        retryable: resp.statusCode >= 500,
      );
    }
    return PaymentSession(
      id: data['id'].toString(),
      provider: provider,
      checkoutUrl: (data['checkout_url'] ?? data['url']).toString(),
      status: (data['status'] ?? 'pending').toString(),
      amount: (data['amount'] as num?) ?? input.amount,
    );
  }

  @override
  Future<PaymentVerification> verifyPayment(String paymentId) async {
    final resp = await _client.get(
      Uri.parse('$baseUrl/checkouts/${Uri.encodeComponent(paymentId)}'),
      headers: {'Authorization': 'Bearer $apiKey'},
    );
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode >= 400) {
      throw OneGateException('Verify failed', code: 'PAYMENT_NOT_FOUND', provider: provider);
    }
    final status = (data['status'] ?? 'pending').toString().toLowerCase();
    return PaymentVerification(
      id: (data['id'] ?? paymentId).toString(),
      provider: provider,
      status: status,
      paid: status == 'paid',
      amount: (data['amount'] as num?) ?? 0,
    );
  }
}
