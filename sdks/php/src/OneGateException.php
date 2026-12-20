<?php

declare(strict_types=1);

namespace OneGateDz;

use RuntimeException;
use Throwable;

final class OneGateException extends RuntimeException
{
    public function __construct(
        string $message,
        public readonly string $errorCode,
        public readonly ?string $provider = null,
        public readonly ?int $statusCode = null,
        public readonly bool $retryable = false,
        ?Throwable $previous = null
    ) {
        parent::__construct($message, 0, $previous);
    }
}
