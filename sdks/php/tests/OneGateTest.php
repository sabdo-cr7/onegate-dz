<?php

declare(strict_types=1);

namespace OneGateDz\Tests;

use OneGateDz\Adapters\ChargilyAdapter;
use OneGateDz\OneGateClient;
use OneGateDz\OneGateException;
use PHPUnit\Framework\TestCase;

final class OneGateTest extends TestCase
{
    public function testChargilyCreateVerifyAndWebhook(): void
    {
        $secret = 'test_sk_php_123';
        $httpMock = static function (string $url, string $method): array {
            if ($method === 'POST') {
                return [201, ['id' => 'chk_php_1', 'amount' => 2500, 'status' => 'pending', 'checkout_url' => 'https://pay.chargily.net/test/1']];
            }
            return [200, ['id' => 'chk_php_1', 'amount' => 2500, 'status' => 'paid']];
        };

        $adapter = new ChargilyAdapter($secret, 'sandbox', $httpMock);
        $client = new OneGateClient([$adapter]);

        $session = $client->createPayment(['amount' => 2500, 'successUrl' => 'https://shop.dz/ok']);
        $this->assertSame('chk_php_1', $session['id']);

        $ver = $client->verifyPayment('chk_php_1');
        $this->assertTrue($ver['paid']);

        $raw = json_encode(['type' => 'checkout.paid', 'data' => ['id' => 'chk_php_1', 'amount' => 2500]], JSON_THROW_ON_ERROR);
        $sig = hash_hmac('sha256', $raw, $secret);
        $evt = $adapter->verifyWebhook($raw, $sig);
        $this->assertSame('payment.paid', $evt['type']);

        $this->expectException(OneGateException::class);
        $adapter->verifyWebhook($raw, 'bad_sig');
    }
}
