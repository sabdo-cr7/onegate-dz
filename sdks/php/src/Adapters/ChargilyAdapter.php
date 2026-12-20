<?php

declare(strict_types=1);

namespace OneGateDz\Adapters;

use OneGateDz\OneGateAdapter;
use OneGateDz\OneGateClient;
use OneGateDz\OneGateException;

final class ChargilyAdapter implements OneGateAdapter
{
    private string $baseUrl;
    /** @var callable */
    private $httpFn;

    public function __construct(
        private readonly string $apiKey,
        string $mode = 'sandbox',
        ?callable $httpFn = null
    ) {
        if (trim($apiKey) === '') {
            throw new OneGateException('Chargily apiKey is required.', 'AUTH_ERROR', 'chargily');
        }
        $this->baseUrl = $mode === 'sandbox'
            ? 'https://pay.chargily.net/test/api/v2'
            : 'https://pay.chargily.net/api/v2';
        $this->httpFn = $httpFn ?? self::defaultHttp(...);
    }

    public function getProvider(): string
    {
        return 'chargily';
    }

    public function createPayment(array $input): array
    {
        $payload = [
            'amount' => $input['amount'],
            'currency' => 'dzd',
            'success_url' => $input['successUrl'],
        ];
        if (!empty($input['orderId'])) {
            $payload['metadata'] = ['orderId' => (string) $input['orderId']];
        }
        [$code, $data] = ($this->httpFn)(
            $this->baseUrl . '/checkouts',
            'POST',
            ['Authorization: Bearer ' . $this->apiKey, 'Content-Type: application/json'],
            json_encode($payload, JSON_THROW_ON_ERROR)
        );
        if ($code >= 400) {
            throw new OneGateException(
                (string) ($data['message'] ?? "Chargily HTTP {$code}"),
                in_array($code, [401, 403], true) ? 'AUTH_ERROR' : 'PROVIDER_UNAVAILABLE',
                'chargily',
                $code,
                $code >= 500
            );
        }
        return [
            'id' => (string) $data['id'],
            'provider' => 'chargily',
            'checkoutUrl' => (string) ($data['checkout_url'] ?? $data['url'] ?? ''),
            'status' => (string) ($data['status'] ?? 'pending'),
            'amount' => (float) ($data['amount'] ?? $input['amount']),
            'currency' => 'DZD',
        ];
    }

    public function verifyPayment(string $paymentId): array
    {
        [$code, $data] = ($this->httpFn)(
            $this->baseUrl . '/checkouts/' . rawurlencode($paymentId),
            'GET',
            ['Authorization: Bearer ' . $this->apiKey],
            null
        );
        if ($code >= 400) {
            throw new OneGateException("Chargily HTTP {$code}", 'PAYMENT_NOT_FOUND', 'chargily', $code);
        }
        $status = strtolower((string) ($data['status'] ?? 'pending'));
        return [
            'id' => (string) ($data['id'] ?? $paymentId),
            'provider' => 'chargily',
            'status' => $status,
            'paid' => $status === 'paid',
            'amount' => (float) ($data['amount'] ?? 0),
            'currency' => 'DZD',
        ];
    }

    public function verifyWebhook(string $rawBody, string $signature): array
    {
        if (!OneGateClient::verifyHmacSha256($rawBody, $signature, $this->apiKey)) {
            throw new OneGateException('Invalid Chargily webhook signature.', 'WEBHOOK_SIGNATURE_INVALID', 'chargily');
        }
        $payload = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
        $checkout = $payload['data'] ?? [];
        return [
            'type' => ($payload['type'] ?? '') === 'checkout.paid' ? 'payment.paid' : 'unknown',
            'provider' => 'chargily',
            'paymentId' => (string) ($checkout['id'] ?? ''),
            'amount' => isset($checkout['amount']) ? (float) $checkout['amount'] : null,
        ];
    }

    /** @return array{int, array<string, mixed>} */
    private static function defaultHttp(string $url, string $method, array $headers, ?string $body): array
    {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => 20,
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $raw = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
        return [$code, is_array($decoded) ? $decoded : []];
    }
}
