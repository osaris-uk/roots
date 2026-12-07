<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Implicit binding key via getRouteKeyName(). */
class Tag extends Model
{
    protected $guarded = [];

    public function getRouteKeyName(): string
    {
        return 'name';
    }
}
