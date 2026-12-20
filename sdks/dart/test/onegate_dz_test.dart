import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';
import 'package:onegate_dz/onegate_dz.dart';

void main() {
  test('ChargilyAdapter creates and verifies payment in Dart', () async {
    final mockClient = MockClient((request) async {
      if (request.method == 'POST') {
        return http.Response(
          jsonEncode({
            'id': 'chk_dart_1',
            'amount': 2500,
            'status': 'pending',
            'checkout_url': 'https://pay.chargily.net/test/dart',
          }),
          201,
        );
      }
      return http.Response(
        jsonEncode({'id': 'chk_dart_1', 'amount': 2500, 'status': 'paid'}),
        200,
      );
    });

    final client = OneGateClient([
      ChargilyAdapter(apiKey: 'test_sk_dart', client: mockClient),
    ]);

    final session = await client.createPayment(
      const CreatePaymentInput(amount: 2500, successUrl: 'https://shop.dz/ok'),
    );
    expect(session.id, equals('chk_dart_1'));

    final ver = await client.verifyPayment('chk_dart_1');
    expect(ver.paid, isTrue);
  });
}
