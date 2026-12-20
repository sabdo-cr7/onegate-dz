<?php

declare(strict_types=1);

namespace OneGateDz;

final class OneGateClient
{
    /** @var array<string, OneGateAdapter> */
    private array $byProvider = [];

    /** @param OneGateAdapter[] $adapters */
    public function __construct(
        private readonly array $adapters,
        private readonly bool $enableFallback = false
    )
    {
        if (count($adapters) === 0) {
            throw new OneGateException('At least one adapter is required.', 'INVALID_INPUT');
        }
        foreach ($adapters as $adapter) {
            $this->byProvider[$adapter->getProvider()] = $adapter;
        }
    }

    /** @param array<string, mixed> $input */
    public function createPayment(array $input, ?string $preferredProvider = null): array
    {
        $amount = (float) ($input['amount'] ?? 0);
        if ($amount <= 0) {
            throw new OneGateException('Amount must be positive.', 'INVALID_INPUT');
        }
        $successUrl = (string) ($input['successUrl'] ?? '');
        if (!filter_var($successUrl, FILTER_VALIDATE_URL)) {
            throw new OneGateException('Valid successUrl is required.', 'INVALID_INPUT');
        }

        $ordered = $preferredProvider !== null
            ? [$this->byProvider[$preferredProvider] ?? throw new OneGateException("Unknown provider {$preferredProvider}", 'INVALID_INPUT')]
            : ($this->enableFallback ? $this->adapters : [$this->adapters[0]]);

        $lastError = null;
        foreach ($ordered as $adapter) {
            try {
                return $adapter->createPayment($input);
            } catch (OneGateException $e) {
                if (!$this->enableFallback || !$e->retryable) {
                    throw $e;
                }
                $lastError = $e;
            }
        }

        throw new OneGateException(
            'All payment providers failed.',
            'ALL_PROVIDERS_FAILED',
            $lastError?->provider,
            $lastError?->statusCode,
            true,
            $lastError
        );
    }

    /** @return array<string, mixed> */
    public function verifyPayment(string $paymentId, ?string $provider = null): array
    {
        $adapter = $provider !== null
            ? ($this->byProvider[$provider] ?? throw new OneGateException("Unknown provider {$provider}", 'INVALID_INPUT'))
            : $this->adapters[0];
        return $adapter->verifyPayment($paymentId);
    }

    public static function verifyHmacSha256(string $rawBody, string $signature, string $secret): bool
    {
        if ($signature === '' || $secret === '') {
            return false;
        }
        $normalized = preg_replace('/^sha256=/i', '', trim($signature)) ?? '';
        $expected = hash_hmac('sha256', $rawBody, $secret);
        return hash_equals($expected, $normalized);
    }
}
