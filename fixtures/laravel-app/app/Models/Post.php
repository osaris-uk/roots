<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Bound by `{post:slug}` explicitly in routes/web.php (binding field). */
class Post extends Model
{
    protected $guarded = [];
}
