<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\User;
use Inertia\Inertia;

class UserController extends Controller
{
    public function index()
    {
        return Inertia::render('Admin/Users');
    }

    public function show(User $user)
    {
        return Inertia::render('Admin/Users', ['user' => $user]);
    }
}
