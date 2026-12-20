<?php

declare(strict_types=1);

namespace OneGateDz;

interface OneGateAdapter
{
    public function getProvider(): string;

    /** @param array<string, mixed> $input */
    public function createPayment(array $input): array;

    /** @return array<string, mixed> */
    public function verifyPayment(string $paymentId): array;
}
